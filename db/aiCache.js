// aiCache: Handler for caching AI responses based on guild, user, and prompt hash

// Import necessary modules
const crypto = require('crypto');
const AiCache = require('../models/aiCache');

// Function for normalizing and hashing prompts
function normalizePrompt(text = '') {
    return String(text).trim().replace(/\s+/g, ' ');
}

// Function for hashing prompts using SHA-256
function hashPrompt(text = '') {
    return crypto.createHash('sha256').update(normalizePrompt(text).toLowerCase()).digest('hex');
}

// Function for getting the cache TTL in hours
function getTtlHours() {
    const n = Number(process.env.AI_CACHE_TTL_HOURS || 24);
    return Number.isFinite(n) && n > 0 ? n : 24;
}

// Function for retrieving cached AI responses
async function getCachedResponse({ guildId, userId, prompt }) {
    const promptHash = hashPrompt(prompt);
    const now = new Date();

    return AiCache.findOne({
        guildId,
        userId,
        promptHash,
        expiresAt: { $gt: now }
    }).lean();
}
// Function for setting cached AI responses
async function setCachedResponse({ guildId, userId, channelId, prompt, responseText, provider }) {
    const promptHash = hashPrompt(prompt);
    const ttlHours = getTtlHours();
    const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);

    await AiCache.findOneAndUpdate(
        { guildId, userId, promptHash },
        {
            $set: {
                channelId: channelId || null,
                promptRaw: normalizePrompt(prompt),
                responseText,
                provider,
                expiresAt,
                createdAt: new Date()
            }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
}

// Export the cache functions for use in other modules
module.exports = {
    getCachedResponse,
    setCachedResponse
};