// Functions to bridge AI commands with Discord bot commands

// Import necessary modules
const { MessageFlags, PermissionsBitField } = require('discord.js');
const { askAIPlanner } = require('./aiService');
const { upsertUser } = require('../../db/userHelper');

const OPTION = {
    SUB_COMMAND: 1,
    SUB_COMMAND_GROUP: 2,
    STRING: 3,
    INTEGER: 4,
    BOOLEAN: 5,
    USER: 6,
    CHANNEL: 7,
    ROLE: 8,
    MENTIONABLE: 9,
    NUMBER: 10,
    ATTACHMENT: 11
};

const DANGEROUS_COMMAND_POLICY = {
    requireAdminByDefault: false,
    commands: {
        ban: { requiredAnyFlags: ['BanMembers', 'Administrator'] },
        unban: { requiredAnyFlags: ['BanMembers', 'Administrator'] },
        'config-guild': { requiredAnyFlags: ['ManageGuild', 'Administrator'] },
        filter: { requiredAnyFlags: ['ManageGuild', 'ManageMessages', 'Administrator'] },
        'lavalink-node': { requiredAnyFlags: ['ManageGuild', 'Administrator'] },
        'load-users': { requiredAnyFlags: ['Administrator'] },
        'support-panel': { requiredAnyFlags: ['ManageChannels', 'Administrator'] }
    }
}

// Function to check if a command is considered dangerous
function isDangerousCommand(commandName) {
    return !!DANGEROUS_COMMAND_POLICY.commands[String(commandName || '').toLowerCase()];
}

// Function to check if a member has a specific permission flag
function hasMemberPermission(member, flag) {
    try {
        return !!member?.permissions?.has(flag);
    } catch {
        return false;
    }
}

// Function to check if a member can run a dangerous command
function canUserRunDangerousCommand(member, commandName) {
    const rule = DANGEROUS_COMMAND_POLICY.commands[String(commandName || '').toLowerCase()];
    if (!rule) return true;

    if (rule.requireAdmin || DANGEROUS_COMMAND_POLICY.requireAdminByDefault) {
        if (hasMemberPermission(member, PermissionsBitField.Flags.Administrator)) return true;
        return false;
    }

    const requiredAny = Array.isArray(rule.requiredAnyFlags) ? rule.requiredAnyFlags : [];
    if (requiredAny.length > 0) {
        return requiredAny.some((flagName) => {
            const flag = PermissionsBitField.Flags[flagName];
            return flag ? hasMemberPermission(member, flag) : false;
        });
    }

    const requiredAll = Array.isArray(rule.requiredAllFlags) ? rule.requiredAllFlags : [];
    if (requiredAll.length > 0) {
        return requiredAll.every((flagName) => {
            const flag = PermissionsBitField.Flags[flagName];
            return flag ? hasMemberPermission(member, flag) : false;
        });
    }

    return true;
}

// Function to convert a value to an array if it's not already
function toArray(value) {
    return Array.isArray(value) ? value : [];
}

// Function to build a catalog of commands from the client
function buildCommandCatalog(client) {
    const catalog = [];

    for (const [name, meta] of client.commands ?? []) {
        const data = meta?.data;
        if (!data?.name) continue;

        catalog.push({
            name: data.name,
            description: data.description || '',
            default_member_permissions: data.default_member_permissions ?? null,
            options: toArray(data.options)
        });
    }

    return catalog.sort((a, b) => a.name.localeCompare(b.name));
}

// Function to simplify command options for easier processing
function simplifyOptions(options = []) {
    return options.map((opt) => ({
        name: opt.name,
        description: opt.description || '',
        type: opt.type,
        required: !!opt.required,
        choices: toArray(opt.choices).map(c => ({ name: c.name, value: c.value })),
        options: simplifyOptions(toArray(opt.options))
    }));
}

// Function to format the command catalog for use in prompts
function formatCatalogForPrompt(catalog) {
    return catalog.map((cmd) => ({
        name: cmd.name,
        description: cmd.description,
        options: simplifyOptions(cmd.options)
    }));
}

// Function to strip code fences from a text block
function stripCodeFences(text) {
    return String(text || '')
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();
}

// Function to extract JSON content from a text block
function extractJSON(text) {
    const raw = stripCodeFences(text);
    const tagged = raw.match(/<json>([\s\S]*?)<\/json>/i);
    if (tagged?.[1]) return tagged[1].trim();

    const first = raw.indexOf('{');
    const last = raw.lastIndexOf('}');
    if (first >= 0 && last > first) return raw.slice(first, last + 1);

    return raw;
}

// Function to safely parse JSON, returning null on failure
function safeJSONParse(text) {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

// Function to get a command by its name from the catalog
function getCommandByName(catalog, name) {
    return catalog.find(c => c.name === name) || null;
}

// Function to get the options for a specific subcommand
function getSubcommandOptions(commandData, subcommandName) {
    const rootOptions = toArray(commandData?.options);

    const subcommands = rootOptions.filter(o => o.type === OPTION.SUB_COMMAND);
    if (subcommands.length === 0) {
        return { subcommand: null, options: rootOptions };
    }

    if (!subcommandName) {
        return { subcommand: null, options: null, availableSubcommands: subcommands.map(s => s.name) };
    }

    const selected = subcommands.find(s => s.name === subcommandName);
    if (!selected) {
        return { subcommand: null, options: null, availableSubcommands: subcommands.map(s => s.name) };
    }

    return { subcommand: selected.name, options: toArray(selected.options) };
}

// Function to parse a boolean value from various string representations
function parseBoolean(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'string') return null;
    const v = value.trim().toLowerCase();
    if (['true', '1', 'si', 'sí', 'yes', 'on'].includes(v)) return true;
    if (['false', '0', 'no', 'off'].includes(v)) return false;
    return null;
}

// Function to clean flags from a payload object
function cleanFlags(payload) {
    if (typeof payload === 'string') return { content: payload };
    if (!payload || typeof payload !== 'object') return { content: '...' };

    const cloned = { ...payload };
    delete cloned.flags;
    return cloned;
}

// Function to resolve a user from various input formats (mention, ID, username, nickname)
async function resolveUser(guild, raw) {
    if (!raw) return null;
    const text = String(raw).trim();
    const mention = text.match(/^<@!?(\d+)>$/);
    const id = mention?.[1] || (text.match(/^\d{15,20}$/)?.[0] ?? null);

    if (id) {
        const m = await guild.members.fetch(id).catch(() => null);
        return m?.user || null;
    }

    const query = text.slice(0, 32);
    const results = await guild.members.fetch({ query, limit: 5 }).catch(() => null);
    if (!results) return null;

    const lower = text.toLowerCase();
    const byExact = results.find(m =>
        m.user.username.toLowerCase() === lower ||
        (m.nickname && m.nickname.toLowerCase() === lower)
    );
    return byExact?.user || results.first()?.user || null;
}

// Function to resolve a channel from various input formats (mention, ID, name)
async function resolveChannel(guild, raw) {
    if (!raw) return null;
    const text = String(raw).trim();
    const mention = text.match(/^<#(\d+)>$/);
    const id = mention?.[1] || (text.match(/^\d{15,20}$/)?.[0] ?? null);

    if (id) return guild.channels.cache.get(id) || null;

    const lower = text.toLowerCase();
    return guild.channels.cache.find(ch => ch.name?.toLowerCase() === lower) || null;
}

// Function to resolve a role from various input formats (mention, ID, name)
async function resolveRole(guild, raw) {
    if (!raw) return null;
    const text = String(raw).trim();
    const mention = text.match(/^<@&(\d+)>$/);
    const id = mention?.[1] || (text.match(/^\d{15,20}$/)?.[0] ?? null);

    if (id) return guild.roles.cache.get(id) || null;

    const lower = text.toLowerCase();
    return guild.roles.cache.find(r => r.name?.toLowerCase() === lower) || null;
}

// Function to check if a member has the required permissions for a command
function hasPermissionForCommand(messageMember, commandData) {
    const bitStr = commandData?.default_member_permissions;
    if (!bitStr) return true;

    try {
        const required = BigInt(bitStr);
        const current = BigInt(messageMember?.permissions?.bitfield ?? 0n);
        return (current & required) === required;
    } catch {
        return true;
    }
}

// Function to resolve arguments for a command based on its options and provided raw arguments
async function resolveArgsForCommand({ message, commandData, subcommandName, args }) {
    const { options, availableSubcommands } = getSubcommandOptions(commandData, subcommandName);

    if (!options) {
        return {
            ok: false,
            error: `Debes indicar subcomando válido para \`${commandData.name}\`: ${availableSubcommands.map(s => `\`${s}\``).join(', ')}`
        };
    }

    const resolved = {};
    const missing = [];

    for (const opt of options) {
        const raw = args?.[opt.name];

        if ((raw === undefined || raw === null || raw === '') && opt.required) {
            missing.push(opt.name);
            continue;
        }

        if (raw === undefined || raw === null || raw === '') continue;

        switch (opt.type) {
            case OPTION.STRING: {
                let v = String(raw);
                if (toArray(opt.choices).length > 0) {
                    const byValue = opt.choices.find(c => String(c.value) === v);
                    const byName = opt.choices.find(c => c.name.toLowerCase() === v.toLowerCase());
                    if (byValue) v = byValue.value;
                    else if (byName) v = byName.value;
                }
                resolved[opt.name] = v;
                break;
            }
            case OPTION.INTEGER: {
                const n = Number(raw);
                if (!Number.isInteger(n)) return { ok: false, error: `\`${opt.name}\` debe ser entero.` };
                resolved[opt.name] = n;
                break;
            }
            case OPTION.NUMBER: {
                const n = Number(raw);
                if (!Number.isFinite(n)) return { ok: false, error: `\`${opt.name}\` debe ser número.` };
                resolved[opt.name] = n;
                break;
            }
            case OPTION.BOOLEAN: {
                const b = parseBoolean(raw);
                if (b === null) return { ok: false, error: `\`${opt.name}\` debe ser booleano (true/false).` };
                resolved[opt.name] = b;
                break;
            }
            case OPTION.USER: {
                const user = await resolveUser(message.guild, raw);
                if (!user) return { ok: false, error: `No encontré usuario para \`${opt.name}\`: ${raw}` };
                resolved[opt.name] = user;
                break;
            }
            case OPTION.CHANNEL: {
                const channel = await resolveChannel(message.guild, raw);
                if (!channel) return { ok: false, error: `No encontré canal para \`${opt.name}\`: ${raw}` };
                resolved[opt.name] = channel;
                break;
            }
            case OPTION.ROLE: {
                const role = await resolveRole(message.guild, raw);
                if (!role) return { ok: false, error: `No encontré rol para \`${opt.name}\`: ${raw}` };
                resolved[opt.name] = role;
                break;
            }
            case OPTION.ATTACHMENT: {
                return { ok: false, error: `\`${opt.name}\` requiere archivo adjunto y no puedo tomarlo desde texto IA todavía.` };
            }
            default:
                resolved[opt.name] = raw;
                break;
        }
    }

    if (missing.length) {
        return {
            ok: false,
            error: `Faltan argumentos requeridos: ${missing.map(m => `\`${m}\``).join(', ')}`
        };
    }

    return { ok: true, subcommand: subcommandName || null, args: resolved };
}

// Function to create an accessor for command options, providing typed getters
function createOptionsAccessor({ subcommand, args }) {
    const get = (name) => args[name];

    return {
        getSubcommand: () => subcommand,
        getString: (name) => get(name) ?? null,
        getInteger: (name) => get(name) ?? null,
        getNumber: (name) => get(name) ?? null,
        getBoolean: (name) => get(name) ?? null,
        getUser: (name) => get(name) ?? null,
        getChannel: (name) => get(name) ?? null,
        getRole: (name) => get(name) ?? null,
        getAttachment: (name) => get(name) ?? null
    };
}

// Function to create an adapter for message-based interactions, mimicking Discord's interaction API
function createMessageInteractionAdapter({ message, commandName, optionsAccessor, member }) {
    let deferred = false;
    let replied = false;
    let lastMessage = null;

    return {
        commandName,
        client: message.client,
        guild: message.guild,
        guildId: message.guildId,
        channel: message.channel,
        channelId: message.channelId,
        user: message.author,
        member: member || message.member,
        deferred: false,
        replied: false,
        options: optionsAccessor,

        async deferReply() {
            deferred = true;
            this.deferred = true;
        },

        async reply(payload) {
            const out = cleanFlags(payload);
            lastMessage = await message.reply(out);
            replied = true;
            this.replied = true;
            return lastMessage;
        },

        async editReply(payload) {
            const out = cleanFlags(payload);

            if (lastMessage) {
                lastMessage = await lastMessage.edit(out).catch(async () => {
                    return message.reply(out);
                });
            } else {
                lastMessage = await message.reply(out);
            }

            replied = true;
            this.replied = true;
            return lastMessage;
        },

        async followUp(payload) {
            const out = cleanFlags(payload);
            return message.channel.send(out);
        }
    };
}

// Function to decide the user's intent using AI, determining if it's a chat, command, or clarification request
async function decideIntentWithAI({ message, cleanedPrompt, catalog }) {
    const catalogForPrompt = formatCatalogForPrompt(catalog);

    const plannerPrompt = `
Eres un router de comandos.
Debes decidir si el usuario quiere:
1) hablar normalmente ("chat"), o
2) ejecutar un comando ("command").

Responde SOLO JSON válido dentro de <json>...</json> con esta forma:
{
  "mode": "chat|command|clarify",
  "command": "nombre_comando_o_null",
  "subcommand": "nombre_subcomando_o_null",
  "args": { "arg1": "valor", "arg2": 1 },
  "question": "pregunta_si_faltan_datos_o_null",
  "confidence": 0.0
}

Reglas:
- SOLO puedes usar comandos de la lista.
- Si falta un dato requerido => mode="clarify" y pregunta en "question".
- Si NO está pidiendo ejecutar, usa mode="chat".
- No expliques nada fuera del JSON.

Comandos disponibles:
${JSON.stringify(catalogForPrompt)}

Texto usuario:
${cleanedPrompt}
`.trim();

    const result = await askAIPlanner({
        prompt: plannerPrompt
    });

    const jsonText = extractJSON(result?.text || '');
    return safeJSONParse(jsonText);
}

// Function to attempt handling an AI command request based on the user's message and cleaned prompt
async function tryHandleAICommandRequest({ message, cleanedPrompt }) {
    
    const enabled = String(process.env.AI_COMMANDS_ENABLED || 'false').toLowerCase() === 'true';
    if (!enabled) return { handled: true }

    const requestMember = await message.guild.members.fetch(message.author.id).catch(() => message.member);

    const client = message.client;
    if (!client?.commands || typeof client.getCommand !== 'function') {
        return { handled: false };
    }

    const catalog = buildCommandCatalog(client);
    if (catalog.length === 0) return { handled: false };

    let decision = null;
    try {
        decision = await decideIntentWithAI({ message, cleanedPrompt, catalog });
    } catch (e) {
        console.warn('[AI-CMD] Router AI falló:', e.message || e);
        return { handled: false };
    }

    if (!decision || decision.mode === 'chat') {
        return { handled: false };
    }

    if (decision.mode === 'clarify') {
        await message.reply(decision.question || 'Me faltan datos para ejecutar ese comando. ¿Me indicas los parámetros?');
        return { handled: true };
    }

    const commandName = String(decision.command || '').trim();
    if (!commandName) return { handled: false };

    const commandData = getCommandByName(catalog, commandName);
    if (!commandData) {
        await message.reply(`No tengo disponible el comando \`${commandName}\`.`);
        return { handled: true };
    }

    if (!hasPermissionForCommand(requestMember, commandData)) {
        await message.reply('No tienes permisos para ejecutar ese comando.');
        return { handled: true };
    }

    if (isDangerousCommand(commandName)) {
        const allowed =canUserRunDangerousCommand(requestMember, commandName);

        if (!allowed) {
            await message.reply('No tenes los permisos para ejecutar este comando.');
            return { handled: true };
        }
    }

    const resolveResult = await resolveArgsForCommand({
        message,
        commandData,
        subcommandName: decision.subcommand || null,
        args: decision.args || {}
    });

    if (!resolveResult.ok) {
        await message.reply(`No pude ejecutar \`${commandName}\`: ${resolveResult.error}`);
        return { handled: true };
    }

    const commandModule = client.getCommand(commandName);
    if (!commandModule || typeof commandModule.execute !== 'function') {
        await message.reply(`El comando \`${commandName}\` no está cargado correctamente.`);
        return { handled: true };
    }

    const optionsAccessor = createOptionsAccessor({
        subcommand: resolveResult.subcommand,
        args: resolveResult.args
    });

    const interaction = createMessageInteractionAdapter({
        message,
        commandName,
        optionsAccessor,
        member: requestMember
    });

    try {
        const userDataPromise = upsertUser(
            message.author.id,
            message.author.username,
            message.guildId
        ).then((result) => result.user);

        const needsUserData = typeof commandModule.execute === 'function' && commandModule.execute.length >= 2;
        const userData = needsUserData ? await userDataPromise : undefined;
        
        await commandModule.execute(interaction, userData);
        await userDataPromise;
        return { handled: true };
    } catch (err) {
        console.error('[AI-CMD] Error ejecutando comando:', err);
        if (!interaction.replied && !interaction.deferred) {
            await message.reply({
                content: 'Ocurrió un error ejecutando el comando por IA.',
                flags: MessageFlags.Ephemeral
            });
        }
        return { handled: true };
    }
}

module.exports = {
    tryHandleAICommandRequest
};