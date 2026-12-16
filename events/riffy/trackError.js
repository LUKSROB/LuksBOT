// Event handler for music error event

// import necessary modules
const { MessageFlags } = require('discord.js');

// Export the track error event handler
module.exports = async ( player, track, error, client ) => {

    const channel = client?.channels?.cache?.get(player.textChannel);

    if (channel) channel.send({ content: `Hubo un error al reproducir: **${track.info.title}**`, flags: MessageFlags.Ephemeral });

    try {
        await player.stop();
    } catch (e) {
        console.log("Error stopping the player:", e);
    }

    const queueSize =typeof player.queue?.size === 'number' ?
        player.queue.size : Array.isArray(player.queue) ?
        player.queue.length : 0;

    if (!player.current && queueSize === 0) {
        await player.destroy().catch(() => null);
    }
    
};