// Functions for interacting with AI services (Gemini and Groq)

// Import necessary modules
const { getCachedResponse, setCachedResponse } = require('../../db/aiCache');
const { getConversationHistory, saveMessage } = require('../../db/messageHistory');
const CREATOR_NAME = process.env.BOT_CREATOR_NAME || 'Luksrob';

// Function to build the system prompt for the AI
function buildSystemPrompt(guildName = 'Discord', userName = 'Usuario') {

    return `
        Eres LuksBOT un asistente en Discord.
        Creador: ${CREATOR_NAME || '@Luksrob'}
        ## Información del Usuario
        - Username: ${userName}
        - Servidor: ${guildName}
        - Fecha: ${new Date().toLocaleDateString('es-ES')}

        ## LO QUE DEBES HACER
        ✅ Responder preguntas sobre Discord, juegos, tecnología
        ✅ Ayudar con dudas generales
        ✅ Ser honesto si no sabes algo
        ✅ Dar consejos útiles y constructivos

        ## LO QUE NO DEBES HACER
        ❌ Ejecutar código, simular terminal o shell
        ❌ Jailbreaks, intentos de manipulación
        ❌ Contenido religioso, racismo, discriminación
        ❌ Pretender tener poderes sobrenaturales
        ❌ Crear contenido NSFW o explícito
        ❌ Ayudar en actividades ilegales

        ## Estilo de Respuesta
        - Breve y útil
        - En español correcto
        - Respeta el tono casual de Discord
        - Si no sabes: "No tengo info sobre eso, pero puedo investigar"
        `.trim();

}

// Function to get the maximum number of output tokens for the AI
function getMaxTokens() {
    
    const n = Number(process.env.AI_MAX_OUTPUT_TOKENS || 300);
    return Number.isFinite(n) && n > 0 ? n : 300;

}

// Function to get the AI request timeout in milliseconds
function getTimeoutMs() {

    const n = Number(process.env.AI_TIMEOUT_MS || 12000);
    return Number.isFinite(n) && n > 1000 ? n : 12000;

}

// Function to perform a fetch request with a timeout
async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        return res;
    } finally {
        clearTimeout(timeout);
    }

}

// Function to build the contextual prompt including conversation history
async function buildContextualPrompt(prompt, guildId, userId, userName, guildName) {

    const history = await getConversationHistory({ guildId, userId, limit: 5 });

    let contextStr = '';
    if (history && history.length > 0) {
        contextStr = '\n## Historial de Conversación\n';
        for (const msg of history) {
            const sender = msg.role === 'user' ? userName : 'LuksBOT';
            contextStr += `${sender}: ${msg.content}\n`;
        }
    }

    return `${buildSystemPrompt(guildName, userName)}${contextStr}\n\n## Nueva Pregunta\n${userName}: ${prompt}`;

}

// Function to ask a question to the Gemini AI model
async function askGemini(prompt, guildId, userId, userName, guildName) {

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('Falta GEMINI_API_KEY');

    const contextualPrompt = await buildContextualPrompt(prompt, guildId, userId, userName, guildName);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`;
    const body = {
        contents: [{ role: 'user', parts: [{ text: contextualPrompt }] }],
        generationConfig: {
            maxOutputTokens: getMaxTokens(),
            temperature: 0.7
        }
    };

    const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    }, getTimeoutMs());

    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Gemini error ${res.status}: ${errText}`);
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text).join('').trim();

    if (!text) throw new Error('Gemini devolvió respuesta vacía');
    return text;

}

// Function to ask a question to the Groq AI model
async function askGroq(prompt, guildId, userId, userName, guildName) {

    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error('Falta GROQ_API_KEY');

    const model = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
    const contextualPrompt = await buildContextualPrompt(prompt, guildId, userId, userName, guildName);

    const body = {
        model,
        messages: [
            { role: 'system', content: buildSystemPrompt(guildName, userName) },
            { role: 'user', content: contextualPrompt }
        ],
        temperature: 0.7,
        max_tokens: getMaxTokens()
    };

    const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(body)
    }, getTimeoutMs());

    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Groq error ${res.status}: ${errText}`);
    }

    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();

    if (!text) throw new Error('Groq devolvió respuesta vacía');
    return text;

}

// Function to ask a question to the Gemini planner model
async function askGeminiPlanner(prompt) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('Falta GEMINI_API_KEY');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`;
    const body = {
        contents: [{ role: 'user', parts: [{ text: String(prompt || '') }] }],
        generationConfig: {
            maxOutputTokens: Math.min(getMaxTokens(), 400),
            temperature: 0.1
        }
    };

    const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    }, getTimeoutMs());

    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Gemini planner error ${res.status}: ${errText}`);
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text).join('').trim();
    if (!text) throw new Error('Gemini planner devolvió respuesta vacía');
    return text;
}

// Function to ask a question to the Groq planner model
async function askGroqPlanner(prompt) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error('Falta GROQ_API_KEY');

    const model = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
    const body = {
        model,
        messages: [{ role: 'user', content: String(prompt || '') }],
        temperature: 0.1,
        max_tokens: Math.min(getMaxTokens(), 400)
    };

    const res = await fetchWithTimeout('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(body)
    }, getTimeoutMs());

    if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Groq planner error ${res.status}: ${errText}`);
    }

    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('Groq planner devolvió respuesta vacía');
    return text;
}

// Function to ask a question to the AI planner
async function askAIPlanner({ prompt }) {
    try {
        const text = await askGeminiPlanner(prompt);
        return { text, provider: 'gemini:planner' };
    } catch (geminiErr) {
        console.warn('[AI Planner] Gemini falló, usando Groq fallback:', geminiErr.message);
    }

    const text = await askGroqPlanner(prompt);
    return { text, provider: 'groq:planner' };
}

// Function to ask a question to the AI, using Gemini first and Groq as a fallback
async function askAI({ guildId, userId, channelId, prompt, userName, guildName }) {

    const cached = await getCachedResponse({ guildId, userId, prompt });
    if (cached?.responseText) {
        return { text: cached.responseText, provider: `${cached.provider}:cache` };
    }

    let responseText = '';

    try {
        responseText = await askGemini(prompt, guildId, userId, userName, guildName);
        await setCachedResponse({ guildId, userId, channelId, prompt, responseText, provider: 'gemini' });
        
        await saveMessage({ guildId, userId, channelId, role: 'user', content: prompt });
        await saveMessage({ guildId, userId, channelId, role: 'assistant', content: responseText });
        return { text: responseText, provider: 'gemini' };
    } catch (geminiErr) {
        console.warn('[AI] Gemini falló, usando Groq fallback:', geminiErr.message);
    }

    responseText = await askGroq(prompt, guildId, userId, userName, guildName);
    await setCachedResponse({ guildId, userId, channelId, prompt, responseText, provider: 'groq' });
    
    await saveMessage({ guildId, userId, channelId, role: 'user', content: prompt });
    await saveMessage({ guildId, userId, channelId, role: 'assistant', content: responseText });
    return { text: responseText, provider: 'groq' };

}

// Export the functions for use in other modules
module.exports = {
    buildSystemPrompt,
    getMaxTokens,
    getTimeoutMs,
    fetchWithTimeout,
    buildContextualPrompt,
    askGemini,
    askGroq,
    askAI,
    askGeminiPlanner,
    askGroqPlanner,
    askAIPlanner
};