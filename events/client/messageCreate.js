// Event handler for message creation

// Import necessary modules
const { MessageFlags } = require('discord.js');
const { getGuildContentFilter, compileGuildFilter } = require('../../db/contentFilter');
const { askAI } = require('../../utils/functions/aiService');
const { tryHandleAICommandRequest } = require('../../utils/functions/aiCommandBridge');
const { upsertUser } = require('../../db/userHelper');

// Export the message create event handler
module.exports = async (message) => {

    if (message.author.bot) return;
    if (!message.guild) return;

    const filterConfig = await getGuildContentFilter(message.guildId);
    const filter = compileGuildFilter(filterConfig);

    if (filter && typeof filter.test === 'function' && filter.test(message.content)) {
        try {
            await message.delete();
            await message.channel.send({
                content: `${message.author}, tu mensaje fue eliminado por el filtro automático de contenido.`,
                allowedMentions: { users: [message.author.id] }
            });
        } catch (error) {
            console.warn('[messageCreate] No se pudo aplicar el filtro automático:', error.message || error);
        }
        return;
    }

    if (message.content.startsWith("/")) {
        const args = message.content.slice(1).split(" ")[0];

        const client = message.client;
        const command = client.getCommand(args);
        if (!command || typeof command.execute !== 'function') {
            await message.reply(`El comando \`${args}\` no fue creado aun, \n si desea solicitarlo, por favor contacte al administrador.`, { flags: MessageFlags.Ephemeral });
            return;
        }

        try {
            
            const userDataPromise = upsertUser(
                message.author.id,
                message.author.username,
                message.guildId
            ).then((result) => result.user);
    
            const needsUserData = typeof command.execute === 'function' && command.execute.length >= 2;
            const userData = needsUserData ? await userDataPromise : undefined;
            await command.execute(message, userData);
            await userDataPromise;
        } catch (error) {
            console.log(`Este comando no existe: ${args}`, error.message);

            message.reply(`El comando \`${args}\` no fue creado aun, \n si desea solicitarlo, por favor contacte al administrador.`, { flags: MessageFlags.Ephemeral });
        }
    }

    const botId = message.client?.user?.id;
    if (!botId) return;

    const mentioned = message.mentions.users.has(botId);
    if (!mentioned) return;

    const cleanedPrompt = message.content
        .replace(new RegExp(`<@!?${botId}>`, 'g'), '')
        .trim();

    if (!cleanedPrompt) {
        await message.reply('Mencióname junto con tu pregunta. Ej: `@LuksBOT cómo configuro el filtro?`');
        return;
    }

    try {
        await message.channel.sendTyping();
        
        const action = await tryHandleAICommandRequest({
            message,
            cleanedPrompt
        });
        
        if (action?.handled) {
            return;
        }

        const result = await askAI({
            guildId: message.guildId,
            userId: message.author.id,
            channelId: message.channelId,
            prompt: cleanedPrompt,
            userName: message.author.username,
            guildName: message.guild.name   
        });

        const text = String(result?.text || '').trim();
        if (!text) {
            await message.reply('No pude generar una respuesta en este momento.');
            return;
        }

        if (text.length <= 2000) {
            await message.reply(text);
        } else {
            await message.reply(text.slice(0, 1990) + '...');
        }
        
    } catch (error) {
        console.error('[AI] Error general:', error.message);
        await message.reply('No pude responder ahora mismo. Intentá nuevamente en unos segundos.');
    }
    
}