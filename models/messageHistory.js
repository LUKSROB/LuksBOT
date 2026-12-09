// Model for storing user message history in Discord

// Import necessary modules
const mongoose = require('mongoose');

// Define the message history schema
const messageHistorySchema = new mongoose.Schema({
    guildId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    channelId: { type: String, required: true, index: true },
    
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true, maxlength: 2000 },
    
    createdAt: { type: Date, default: Date.now, index: true },
    expiresAt: { type: Date, required: true }
}, { strict: true });

// Create indexes for efficient querying and automatic expiration of message history entries
messageHistorySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
messageHistorySchema.index({ guildId: 1, userId: 1, createdAt: -1 });

// Export the message history model
module.exports = mongoose.model('MessageHistory', messageHistorySchema);