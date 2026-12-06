// Command to fetch and display lyrics for the currently playing track

// Import necessary modules
const { EmbedBuilder, SlashCommandBuilder, MessageFlags } = require('discord.js');
const { fetchLyrics, parseSyncedLyrics, getSyncedLyricsInRange, buildLiveLyricsDescription } = require('../../utils/functions/music');
const { COLORS } = require('../../config.json');

const LEAD_MS = Math.max(0, Math.min(3000, Number(process.env.LYRICS_LEAD_MS || 1800)));
const LOOKBEHIND_MS = Math.max(0, Math.min(10000, Number(process.env.LYRICS_LOOKBEHIND_MS || 1500)));
const LOOKAHEAD_MS = Math.max(3000, Math.min(60000, Number(process.env.LYRICS_LOOKAHEAD_MS || 20000)));
const MAX_LINES = Math.max(4, Math.min(60, Number(process.env.LYRICS_MAX_LINES || 25)));

// Export the lyrics command
module.exports = {
    // Define the command data and execution logic
    data: new SlashCommandBuilder()
        .setName('lyrics')
        .setDescription('Fetch and display lyrics for the currently playing track')
        .addStringOption(option =>
            option.setName('song')
                .setDescription('The song to fetch lyrics for')
                .setRequired(false)
        )
        .addStringOption(option =>
            option.setName('artist')
                .setDescription('The artist of the song')
                .setRequired(false)
        ),
    // Execute the command when invoked
    execute: async(interaction) => {

        const player = interaction.client.riffy.players?.get(interaction.guild.id);
        const song = interaction.options.getString('song');
        const artist = interaction.options.getString('artist');

        await interaction.deferReply();

        if ((song && !artist) || (!song && artist)) {
            return await interaction.editReply({
                content: 'Debes especificar canción y artista juntos, o ninguno para usar la canción actual.',
                flags: MessageFlags.Ephemeral
            });
        }

        let targetTrack, targetArtist;

        if (song && artist) {
            targetTrack = song;
            targetArtist = artist;
        } else {
            if (!player || !player.current) {
                return await interaction.editReply({
                    content: 'No hay ninguna canción reproduciéndose actualmente.',
                    flags: MessageFlags.Ephemeral
                });
            }
            targetTrack = player.current;
            targetArtist = undefined;
        }

        try {
            const lyricsData = await fetchLyrics(targetTrack, targetArtist);
            const lyrics = lyricsData?.synced || lyricsData?.plain;

            const state = player?._lyricsState || {};
            state.requested = true;
            state.plainLyrics = lyricsData?.plain || state.plainLyrics || null;
            
            if ((!state.syncedTimeline || state.syncedTimeline.length === 0) && lyricsData?.synced) {
                state.syncedTimeline = parseSyncedLyrics(lyricsData.synced);
            }

            const liveTrackKey = player?.current?.encoded || `${player?.current?.info?.identifier || ''}:${player?.current?.info?.title || ''}`;
            state.liveTrackKey = liveTrackKey;

            const now = Number(player.position || 0);
            const anchor = Math.max(0, now + LEAD_MS);
            const from = Math.max(0, anchor - LOOKBEHIND_MS);
            const to = anchor + LOOKAHEAD_MS;
            const lines = getSyncedLyricsInRange(state.syncedTimeline || [], from, to, MAX_LINES);

            if (!lyrics) {
                return await interaction.editReply({ content: 'No se encontraron letras para esta canción.', flags: MessageFlags.Ephemeral });
            }

            if (player && player.current && targetTrack === player.current) {
                const state = player._lyricsState || {};
                state.requested = true;
                state.plainLyrics = lyricsData?.plain || state.plainLyrics || null;
                player._lyricsState = state;
            }

            const description = lines.length
                ? buildLiveLyricsDescription(lines)
                : 'Sincronizando letras...';

            const embed = new EmbedBuilder()
                .setTitle(`🎤 Letra de ${targetTrack?.info?.title || targetTrack}`)
                .setDescription(description.slice(0, 4000))
                .setColor(player._cachedColor || COLORS.PRIMARY);

            await interaction.editReply({ embeds: [embed] });
            const replyMsg = await interaction.fetchReply();
            state.liveMessage = replyMsg;
            state.lastWindowEndMs = now;
            player._lyricsState = state;

        } catch (err) {
            console.error('[lyrics] Error:', err);
            return await interaction.editReply({ content: `Hubo un error al obtener la letra`, flags: MessageFlags.Ephemeral });
        }
    }
};