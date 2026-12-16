// Event handler for voice state updates to manage auto-disconnect logic

// Import necessary modules
const { evaluateVoiceAutoDisconnect } = require('../../utils/functions/music');

// Export the voiceStateUpdate event handler
module.exports = async (oldState, newState, client) => {

    const guildId = newState.guild?.id || oldState.guild?.id;
    if (!guildId) return;

    const player = client.riffy.players?.get(guildId);
    if (!player) return;

    const botVoiceChannelId = player.voiceChannel;
    if (!botVoiceChannelId) return;

    const oldChannelId = oldState.channelId;
    const newChannelId = newState.channelId;

    const affectsBotChannel =
        oldChannelId === botVoiceChannelId ||
        newChannelId === botVoiceChannelId;

    if (!affectsBotChannel) return;

    console.log(guildId, botVoiceChannelId, oldChannelId, newChannelId)

    await evaluateVoiceAutoDisconnect(client, guildId);
    
}