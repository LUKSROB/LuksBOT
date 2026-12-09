// Model for caching AI responses

// import necessary modules
const mongoose = require('mongoose');

// Define the AI cache schema
const aiCacheSchema = new mongoose.Schema({
    guildId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    channelId: { type: String, default: null },

    promptHash: { type: String, required: true },
    promptRaw: { type: String, required: true },

    responseText: { type: String, required: true },
    provider: { type: String, enum: ['gemini', 'groq'], required: true },

    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true }
}, { strict: true });

// Create indexes for efficient querying and automatic expiration of cache entries
aiCacheSchema.index({ guildId: 1, userId: 1, promptHash: 1 }, { unique: true });
aiCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Export the AI cache model
module.exports = mongoose.model('AiCache', aiCacheSchema);