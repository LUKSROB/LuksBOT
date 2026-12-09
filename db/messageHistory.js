// messageHistory: Handler for storing and retrieving user message history in Discord

// Import necessary modules
const MessageHistory = require('../models/messageHistory');

const HISTORY_TTL_DAYS = 2;
const MAX_HISTORY_MESSAGES = 5;

// Function for saving a message to the history
async function saveMessage({ guildId, userId, channelId, role, content }) {
    const expiresAt = new Date(Date.now() + HISTORY_TTL_DAYS * 24 * 60 * 60 * 1000);

    return MessageHistory.create({
        guildId,
        userId,
        channelId,
        role,
        content: content.slice(0, 2000),
        expiresAt
    });
}

// Function for retrieving the conversation history for a user in a guild
async function getConversationHistory({ guildId, userId, limit = MAX_HISTORY_MESSAGES }) {
    const messages = await MessageHistory.find({
        guildId,
        userId
    })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();

    return messages.reverse();
}

// Function for clearing a user's message history in a guild
async function clearUserHistory({ guildId, userId }) {
    return MessageHistory.deleteMany({ guildId, userId });
}

// Export the message history functions for use in other modules
module.exports = {
    saveMessage,
    getConversationHistory,
    clearUserHistory
};