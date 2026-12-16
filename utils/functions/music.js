// Functions to manage music playback

// Import necessary modules
const { EmbedBuilder, MessageFlags } = require('discord.js');
const { convertTime } = require('./convertTime');
const { COLORS } = require('../../config.json');
const connectionQueueByGuild = new Map();

const LYRICS_LEAD_MS = Math.max(0, Math.min(3000, Number(process.env.LYRICS_LEAD_MS || 1800)));
const LYRICS_LOOKBEHIND_MS = Math.max(0, Math.min(10000, Number(process.env.LYRICS_LOOKBEHIND_MS || 1500)));
const LYRICS_LOOKAHEAD_MS = Math.max(3000, Math.min(60000, Number(process.env.LYRICS_LOOKAHEAD_MS || 20000)));
const LYRICS_MAX_LINES = Math.max(4, Math.min(60, Number(process.env.LYRICS_MAX_LINES || 25)));
const AUTO_DC_EMPTY_MS = 30000 || Math.max(10000, Number(process.env.AUTO_DC_EMPTY_MS || 5 * 60 * 1000));

// Function to get the count of human listeners in a voice channel
function getHumanListenersCount(guild, voiceChannelId) {
    
    const channel = guild?.channels?.cache?.get(voiceChannelId);
    if (!channel?.members) return 0;

    return channel.members.filter((member) => {
        if (member.user?.bot) return false;

        const deaf = member.voice?.selfDeaf || member.voice?.serverDeaf;
        return !deaf;
    }).size;

}

// Function to clear the auto-disconnect timer for a specific guild
function clearVoiceEmptyTimer(client, guildId) {

    if (!client?.voiceEmptyTimers) return;

    const timer = client.voiceEmptyTimers.get(guildId);
    if (timer) {
        clearTimeout(timer);
        client.voiceEmptyTimers.delete(guildId);
    }

}

// Function to evaluate whether the bot should auto-disconnect from a voice channel due to inactivity
async function evaluateVoiceAutoDisconnect(client, guildId) {

    if (!client?.riffy || !guildId) return;

    if (!client.voiceEmptyTimers) {
        client.voiceEmptyTimers = new Map();
    }

    const player = client.riffy.players.get(guildId);

    if (!player || !player.connected) {
        clearVoiceEmptyTimer(client, guildId);
        return;
    }

    const guild = client.guilds.cache.get(guildId);
    const voiceChannelId = player.voiceChannel || guild?.members?.me?.voice?.channelId;

    if (!guild || !voiceChannelId) {
        clearVoiceEmptyTimer(client, guildId);
        return;
    }

    const listeners = getHumanListenersCount(guild, voiceChannelId);
    console.log(listeners);

    if (listeners > 0) {
        clearVoiceEmptyTimer(client, guildId);
        return;
    }

    if (client.voiceEmptyTimers.has(guildId)) return;

    try {
        const timeout = setTimeout(async () => {
            client.voiceEmptyTimers.delete(guildId);

            const freshPlayer = client.riffy.players.get(guildId);
            if (!freshPlayer) return;

            const freshGuild = client.guilds.cache.get(guildId);
            const freshVoiceChannelId = freshPlayer.voiceChannel || freshGuild?.members?.me?.voice?.channelId;
            if (!freshGuild || !freshVoiceChannelId) return;

            const freshListeners = getHumanListenersCount(freshGuild, freshVoiceChannelId);

            if (freshListeners > 0) return;

            const textChannel = client.channels.cache.get(freshPlayer.textChannel);
            await textChannel?.send(
                `Me desconecto porque el canal de voz estuvo vacío por ${Math.floor(AUTO_DC_EMPTY_MS / 60000)} minutos.`
            ).catch(() => null);

            client.activityManager?.clearMusic(guildId);
            await freshPlayer.destroy().catch(() => null);

            const meVoice = freshGuild?.members?.me?.voice;
            if (meVoice?.channelId) {
                await meVoice.disconnect().catch(() => null);
            }
        }, AUTO_DC_EMPTY_MS);

        client.voiceEmptyTimers.set(guildId, timeout);
    } catch (error) {
        console.error("Error setting voice empty timer:", error.message);
    }

}

// Function to sleep for a specified duration (in milliseconds)
function sleep(ms) {

    return new Promise((resolve) => setTimeout(resolve, ms));

}

// Function to execute a task with a lock for a specific guild connection
async function withGuildConnectionLock(guildId, task) {

    const previous = connectionQueueByGuild.get(guildId) || Promise.resolve();

    let releaseCurrent;
    const current = new Promise((resolve) => {
        releaseCurrent = resolve;
    });

    connectionQueueByGuild.set(guildId, current);

    await previous.catch(() => {});

    try {
        return await task();
    } finally {
        releaseCurrent();
        if (connectionQueueByGuild.get(guildId) === current) {
            connectionQueueByGuild.delete(guildId);
        }
    }

}

// Function to ensure a player connection for a guild
async function ensurePlayerConnection(client, guild, member, channel, existingPlayer) {

    return withGuildConnectionLock(guild.id, async () => {
        let player = existingPlayer;
        const failover = client.lavalinkFailover;

        if (failover && typeof failover.ensureReady === 'function') {
            const ready = await failover.ensureReady(20000, `play:${guild.id}`);
            if (!ready) {
                return null;
            }
        }

        if (
            player &&
            player.connected &&
            player.voiceChannel === member.voice.channel.id
        ) {
            return player;
        }

        if (
            player &&
            !player.connected &&
            player.voiceChannel === member.voice.channel.id
        ) {
            try {
                player.connect({
                    guildId: guild.id,
                    voiceChannel: member.voice.channel.id,
                    deaf: true,
                    mute: false
                });

                let reconnectTries = 10;
                while (reconnectTries > 0 && !player.connected) {
                    await sleep(200);
                    reconnectTries--;
                }

                if (player.connected) {
                    return player;
                }
            } catch (_) {}
        }

        if (player) {
            try {
                await player.destroy();
            } catch (_) {}
        }

        try {
            player = client.riffy.createConnection({
                guildId: guild.id,
                voiceChannel: member.voice.channel.id,
                textChannel: channel.id,
                deaf: true
            });
        } catch (_) {
            return null;
        }

        let tries = 20;
        while (tries > 0 && !player.connected) {
            await sleep(200);
            tries--;
        }

        return player;
    });

}

// Function to play with connection retry logic
async function playWithConnectionRetry(interaction, player) {

    const { guild, member } = interaction;

    try {
        await player.play();
        return true;
    } catch (err) {
        const message = err?.message || '';
        const isConnectionNotInitiated = message.includes('Player connection is not initiated');

        if (!isConnectionNotInitiated) {
            throw err;
        }

        try {
            player.connect({
                guildId: guild.id,
                voiceChannel: member.voice.channel.id,
                deaf: true,
                mute: false
            });
            await sleep(1500);
            await player.play();
            return true;
        } catch (_) {
            await interaction.editReply('No se pudo establecer la conexión de voz con Lavalink. Intenta nuevamente.');
            return false;
        }
    }

}

// Function to play a song or playlist with the given player and interaction context
async function play( interaction, player ) {
    
    const { member, client, channel, options, guild, } = interaction;
    const query = options.getString('query');
    const volumeLevel = interaction.options.getNumber('volume');
    let reply

    player = await ensurePlayerConnection(client, guild, member, channel, player);

    if (!player || !player.connected) {
        await interaction.editReply('No pude iniciar la conexión de voz. Intenta nuevamente en unos segundos.');
        return null;
    }

    if (volumeLevel) {
        reply = await volume(interaction, player, volumeLevel, true);
    }

    try {
        const resolve = await client.riffy.resolve({ query: query, requester: member.user.tag });
        const { loadType, tracks, playlistInfo } = resolve;

        if (loadType === 'playlist') {
            for (const track of tracks) {
                track.info.requester = member;
                await player.queue.add(track);
            }

            await interaction.editReply(`${tracks.length} canciones de ${playlistInfo.name} fueron añadidas a la cola.\n${reply ? reply : ''}`);

            if (!player.playing && !player.paused) {
                if (!player.connected) {
                    await interaction.editReply('La conexión de voz no está lista todavía. Vuelve a intentarlo.');
                    return null;
                }
                const started = await playWithConnectionRetry(interaction, player);
                if (!started) {
                    return null;
                }
            }

        } else if (loadType === 'search' || loadType === 'track') {
            const track = tracks.shift();
            track.info.requester = member;

            await player.queue.add(track);

            await interaction.editReply(`**${track.info.title}** fue añadida a la cola.\n${reply ? reply : ''}`);

            if (!player.playing && !player.paused) {
                if (!player.connected) {
                    await interaction.editReply('La conexión de voz no está lista todavía. Vuelve a intentarlo.');
                    return null;
                }
                const started = await playWithConnectionRetry(interaction, player);
                if (!started) {
                    return null;
                }
            }
        
        } else {
            await interaction.editReply(`No se encontraron resultados para esa canción.`);
        }
    } catch (error) {
        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply('Ocurrió un error al intentar reproducir la canción.');
        } else {
            await interaction.editReply('Ocurrió un error al intentar reproducir la canción.');
        }
    }

    return player;

}

// Function to pause or resume the current track
async function pause( interaction, player ) {

    try {
        player.paused ? await player.pause(false) : await player.pause(true);
        return await interaction.editReply(player.paused ? 'Canción pausada ⏸️' : 'Canción reanudada ▶️');

    } catch (err) {
        return await interaction.editReply({ content: `❌ ¡Error al pausar/reanudar la música!`, flags: MessageFlags.Ephemeral });
    }

}

// Function to resume the current track
async function resume( interaction, player ) {

    try {
        if (!player.paused) {
            return await interaction.editReply({ content: 'La música ya está en reproducción.', flags: MessageFlags.Ephemeral });
        }

        await player.pause(false);
        return await interaction.editReply('Canción reanudada ▶️');

    } catch (err) {
        return await interaction.editReply({ content: `❌ ¡Error al reanudar la música!`, flags: MessageFlags.Ephemeral });
    }

}

// Function to skip the current track
async function skip( interaction, player ) {

    const { member } = interaction;

    const currentTrack = player.current;
    
    if (!currentTrack) {
        return await interaction.editReply({ content: 'No hay ninguna canción reproduciéndose.', flags: MessageFlags.Ephemeral });
    }

    const requesterId = currentTrack.info?.requester?.id || currentTrack.info?.requester?.user?.id;
    if (requesterId && requesterId !== member.id) {
        return await interaction.editReply({ content: "Solo el que solicitó la canción puede saltarla.", flags: MessageFlags.Ephemeral });
    }

    try {
        const title = currentTrack.info.title;
        await player.stop();
        return await interaction.editReply({ content: `Canción saltada: ${title} ${player.queue?.length !== 0 ? `\nReproduciendo: ${player.queue[0].info.title}` : ''}`, flags: MessageFlags.Ephemeral });

    } catch (err) {
        return await interaction.editReply({ content: `❌ ¡Error al saltar la canción!`, flags: MessageFlags.Ephemeral });
    }

}

// Function to stop the current playback
async function stop( interaction, player ) {

    const { member } = interaction;

    if (!player.current) {
        return await interaction.editReply({ content: 'No hay ninguna canción reproduciéndose.', flags: MessageFlags.Ephemeral });
    }
    
    const requesterId = player.current.info?.requester?.id || player.current.info?.requester?.user?.id;
    if (requesterId && requesterId !== member.id) {
        return await interaction.editReply({ content: "Solo el que solicitó la canción puede detenerla.", flags: MessageFlags.Ephemeral });
    }
    
    try {
        interaction.client.activityManager?.clearMusic(player.guildId);
        
        clearVoiceEmptyTimer(interaction.client, player.guildId);
        await player.destroy();
        return await interaction.editReply({ content: 'Reproducción detenida ⏹️', flags: MessageFlags.Ephemeral });

    } catch (err) {
        return await interaction.editReply({ content: `❌ ¡Error al detener la reproducción!`, flags: MessageFlags.Ephemeral });
    }

}

// Function to adjust the volume
async function volume( interaction, player, volume, isCommand = false ) {

    try {
        if (isCommand) {
            await player.setVolume(volume);
            return `Volumen ajustado a ${volume} 🔊`;
        } else {
            await player.setVolume(volume);
            return await interaction.editReply(`Volumen ajustado a ${volume} 🔊`);
        }
        
    } catch (err) {
        return await interaction.editReply({ content: `❌ ¡Error al ajustar el volumen!`, flags: MessageFlags.Ephemeral });
    }

}

// Function to toggle or set the loop mode
async function loop( interaction, player, mode = null ) {

    try {
        if (mode) {
            await player.setLoop(mode);
            return await interaction.editReply(`Bucle de ${mode} activado 🔁`);
        
        } else if (player.loop === 'track') {
            await player.setLoop('queue');
            return await interaction.editReply('Bucle de lista de reproducción activado 🔂');

        } else if (player.loop === 'queue') {
            await player.setLoop('none');
            return await interaction.editReply('Bucle desactivado ⏹️');

        } else if (player.loop === 'none') {
            await player.setLoop('track');
            return await interaction.editReply('Bucle de canción activado 🔁');
        }
        
    } catch (err) {
        return await interaction.editReply({ content: `❌ ¡Error al cambiar el estado de bucle!`, flags: MessageFlags.Ephemeral });
    }

}

// Function to display the current queue
async function queue( interaction, player ) {

    if (player.queue.size === 0) {
        return await interaction.editReply({ content: 'La cola está vacía.', flags: MessageFlags.Ephemeral });
    }

    const tracks = player.queue.map(track => {
        return `• **${track.info.title.length < 26 ? track.info.title : track.info.title.slice(0, 26) + '...'}** - ${track.info.author}`;
    }).slice(0, 30);

    let description = tracks.join('\n');
    if (player.queue.size > 30) {
        description += `\n\n...y ${player.queue.size - 30} más`;
    }

    const embed = new EmbedBuilder()
        .setTitle('Cola de reproducción')
        .setDescription(description)
        .setFooter({ text: `Total de canciones: ${player.queue.size}` })
        .setColor(COLORS.PRIMARY);

    return await interaction.editReply({ embeds: [embed] });

}

// Function to destroy the player and clear the music activity
async function destroy(player, channel, embed) {

    channel?.client?.activityManager?.clearMusic(player.guildId);

    clearVoiceEmptyTimer(channel?.client, player.guildId);
    await player.destroy();
    await channel.send({ embeds: [embed] });

}

// Funtion to fetch lyrics for a track
async function fetchLyrics(track, artist) {

    const trackName =
        typeof track === 'string' ? track.trim() : String(track?.info?.title || '').trim();

    const fallbackArtistFromTrack =
        typeof track === 'string' ? '' : String(track?.info?.author || '').trim();

    const artistName = String(artist || fallbackArtistFromTrack || '').trim();

    if (!trackName) {
        return { synced: null, plain: null, duration: 0 };
    }

    const params = new URLSearchParams();
    params.set('track_name', trackName);
    if (artistName) {
        params.set('artist_name', artistName);
    }

    const response = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
        headers: {
            'User-Agent': 'LuksBOT/1.0'
        }
    });

    if (response.status === 404) {
        return { synced: null, plain: null, duration: 0 };
    }

    if (response.status === 429) {
        const retryAfter = response.headers.get('Retry-After');
        throw new Error(`LRCLIB_RATE_LIMIT${retryAfter ? `:${retryAfter}` : ''}`);
    }

    if (!response.ok) {
        let details = '';
        try {
            details = await response.text();
        } catch {}
        throw new Error(`LRCLIB_HTTP_${response.status}${details ? ` - ${details}` : ''}`);
    }
    
    const data = await response.json();

    return {
        synced: data.syncedLyrics || null,
        plain: data.plainLyrics || null,
        duration: data.duration || 0
    }

}

// Get the synced lyric line at a specific position in the timeline
function getSyncedLyricsInRange(timeline, fromMs, toMs, maxLines = 12) {
    if (!Array.isArray(timeline) || timeline.length === 0) {
        return [];
    }

    const start = Math.max(0, Number(fromMs || 0));
    const end = Math.max(start, Number(toMs || 0));

    const lines = [];
    for (const item of timeline) {
        if (item.timeMs < start) {
            continue;
        }
        if (item.timeMs > end) {
            break;
        }
        lines.push(item);
    }

    if (lines.length > maxLines) {
        return lines.slice(lines.length - maxLines);
    }

    return lines;
}

// Build a description string for live lyrics display
function buildLiveLyricsDescription(lines) {
    if (!Array.isArray(lines) || lines.length === 0) {
        return 'Sin líneas nuevas en este intervalo.';
    }
    return lines.map((l) => `\`[${convertTime(l.timeMs)}]\` ${l.text}`).join('\n');
}

// Parse synced lyrics from LRC format into a timeline array
function parseSyncedLyrics(syncedLyrics) {
    if (typeof syncedLyrics !== 'string' || !syncedLyrics.trim()) {
        return [];
    }

    const lines = syncedLyrics.split(/\r?\n/g);
    const timeline = [];
    const timestampRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

    for (const rawLine of lines) {
        if (!rawLine) {
            continue;
        }

        const stamps = [...rawLine.matchAll(timestampRegex)];
        if (stamps.length === 0) {
            continue;
        }

        const text = rawLine.replace(timestampRegex, '').trim();
        if (!text) {
            continue;
        }

        for (const stamp of stamps) {
            const minutes = Number(stamp[1] || 0);
            const seconds = Number(stamp[2] || 0);
            const decimalsRaw = stamp[3] || '0';
            const decimals = Number(decimalsRaw.padEnd(3, '0').slice(0, 3));
            const timeMs = (minutes * 60 * 1000) + (seconds * 1000) + decimals;

            timeline.push({
                timeMs,
                text
            });
        }
    }

    timeline.sort((a, b) => a.timeMs - b.timeMs);
    return timeline;
}

// Get the synced lyric line at a specific position in the timeline
function getSyncedLyricAtPosition(timeline, positionMs) {
    if (!Array.isArray(timeline) || timeline.length === 0) {
        return null;
    }

    const target = Number(positionMs || 0);
    if (Number.isNaN(target) || target < timeline[0].timeMs) {
        return null;
    }

    let left = 0;
    let right = timeline.length - 1;
    let bestIndex = -1;

    while (left <= right) {
        const middle = Math.floor((left + right) / 2);
        const value = timeline[middle].timeMs;
        if (value <= target) {
            bestIndex = middle;
            left = middle + 1;
        } else {
            right = middle - 1;
        }
    }

    if (bestIndex < 0) {
        return null;
    }

    const selected = timeline[bestIndex];
    return {
        index: bestIndex,
        text: selected.text
    };
}

async function updateLiveLyricsMessage(player, track, fromMs, toMs) {
    const lyricsState = player._lyricsState;
    if (!lyricsState?.requested || !lyricsState?.liveMessage) {
        return;
    }

    const currentTrackKey = track?.encoded || `${track?.info?.identifier || ''}:${track?.info?.title || ''}`;
    if (lyricsState.liveTrackKey !== currentTrackKey) {
        return;
    }

    const timeline = Array.isArray(lyricsState.syncedTimeline) ? lyricsState.syncedTimeline : [];
    if (!timeline.length) {
        return;
    }

    const rawEnd = Number(toMs ?? 0);
    const anchor = Math.max(0, rawEnd + LYRICS_LEAD_MS);
    const start = Math.max(0, anchor - LYRICS_LOOKBEHIND_MS);
    const end = anchor + LYRICS_LOOKAHEAD_MS;
    const lines = getSyncedLyricsInRange(timeline, start, end, LYRICS_MAX_LINES);

    lyricsState.lastWindowEndMs = rawEnd;

    if (!lines.length) {
        return;
    }

    const embed = new EmbedBuilder()
        .setTitle(`🎤 Letra en vivo: ${track?.info?.title || 'Canción actual'}`)
        .setDescription(buildLiveLyricsDescription(lines).slice(0, 4000))
        .setColor(player._cachedColor || COLORS.PRIMARY)
        .setFooter({ text: `Ventana ${convertTime(start)} → ${convertTime(end)}` });

    await lyricsState.liveMessage.edit({ embeds: [embed] }).catch(() => null);

}

// Export the functions for use in other modules
module.exports = {
    getHumanListenersCount,
    clearVoiceEmptyTimer,
    evaluateVoiceAutoDisconnect,
    sleep,
    withGuildConnectionLock,
    ensurePlayerConnection,
    playWithConnectionRetry,
    play,
    pause,
    resume,
    stop,
    skip,
    volume,
    loop,
    queue,
    destroy,
    fetchLyrics,
    getSyncedLyricsInRange,
    buildLiveLyricsDescription,
    parseSyncedLyrics,
    getSyncedLyricAtPosition,
    updateLiveLyricsMessage
};