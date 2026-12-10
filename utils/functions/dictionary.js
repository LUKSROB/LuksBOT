
const { EmbedBuilder } = require('discord.js');
const axios = require('axios');
const { COLORS } = require('../../config.json');
const RAE_KEY = process.env.RAE_KEY;

async function FreeDictionary(word) {
	try {
		const response = await axios.get(
			`https://api.dictionaryapi.dev/api/v2/entries/en/${word}`,
			{ timeout: 5000 }
		);

		const entry = response.data[0];
		if (!entry) return null;

		const meanings = entry.meanings[0];
		const definitions = meanings.definitions.slice(0, 3);

		return {
			word: entry.word,
			pronunciation: entry.phonetic || 'N/A',
			audioUrl: entry.phonetics[0]?.audio || null,
			definitions: definitions.map(d => ({
				type: meanings.partOfSpeech,
				definition: d.definition,
				example: d.example || null,
				synonym: d.synonyms?.[0] || null,
			})),
			synonyms: meanings.synonyms?.slice(0, 5) || [],
			antonyms: meanings.antonyms?.slice(0, 5) || [],
			origin: entry.origin || null,
			source: 'Free Dictionary API',
		};
	} catch (error) {
		console.error('[Free Dictionary Error]:', error.message);
		return null;
	}
}


async function RAE(word) {
	try {
		const response = await axios.get(
			`https://rae-api.com/api/words/${word}?api_key=${RAE_KEY}`,
			{ timeout: 5000 }
		);

		const data = response.data?.data;
		if (!data?.meanings?.length) return null;

        const entry = data.meanings[0];
		const definitions = entry.senses?.slice(0, 3).map(sense => ({
			type: sense.category_labels || sense.category || 'undefined',
			definition: sense.description || 'No definition',
			example: sense.examples?.[0] || null,
		})) || [];

		return {
			word: entry.lemma || word,
			pronunciation: 'N/A',
			audioUrl: null,
			definitions,
			synonyms: entry.senses?.flatMap(s => s.synonyms) || [],
			antonyms: entry.senses?.flatMap(s => s.antonyms) || [],
			origin: entry.origin?.raw || null,
			source: 'RAE (Real Academia Española)',
		};
	} catch (error) {
		console.error('[RAE Error]:', error.message);
		return null;
	}
}


async function Wiktionary(word, lang = 'en') {
	try {
		lang = lang === 'es' ? 'es' : lang === 'en' ? 'en' : lang;
		const urlBase = `https://${lang}.wiktionary.org/w/api.php`;

		const response = await axios.get(urlBase, {
            headers: {
                'User-Agent': 'LuksBOT/1.9.4 (https://github.com/LUKSROB/LuksBOT; mailto:lukasrob025@gmail.com)'
            },
			params: {
				action: 'query',
				titles: word,
				prop: 'extracts',
				explaintext: true,
				format: 'json',
			},
			timeout: 5000,
		});

		const pages = response.data.query.pages;
		const page = Object.values(pages)[0];

		if (!page.extract) return null;

		const extract = page.extract.substring(0, 500);

		return {
			word: page.title,
			pronunciation: 'N/A',
			audioUrl: null,
			definitions: [
				{
					type: 'undefined',
					definition: extract,
					example: null,
				},
			],
			synonyms: [],
			antonyms: [],
			origin: null,
			source: `Wiktionary (${lang.toUpperCase()})`,
		};
	} catch (error) {
		console.error('[Wiktionary Error]:', error.message);
		return null;
	}
}


function autoDetect(word) {
	const spanishPattern = /[áéíóúñü]/gi;
	const accentPattern = /[àâäãè]/gi;

	if (spanishPattern.test(word)) return 'es';
	if (accentPattern.test(word)) return 'en';

	// Palabras comunes en español
	const common = ['el', 'la', 'de', 'que', 'y', 'a', 'en', 'un', 'ser', 'se', 'no', 'haber', 'por', 'con', 'su', 'para', 'es', 'al', 'lo', 'como', 'más'];
	if (common.includes(word)) return 'es';

	return 'en';
}


function createEmbed(result, word, lang) {

	const embed = new EmbedBuilder()
		.setColor(COLORS.GAMES)
		.setTitle(`📖 ${result.word}`)
		.setDescription(`**Fuente:** ${result.source}`)
		.setFooter({ text: `Idioma: ${lang.toUpperCase()}` });

	if (result.pronunciation && result.pronunciation !== 'N/A') {
		embed.addFields({
			name: '🔊 Pronunciación',
			value: `\`${result.pronunciation}\``,
		});
	}

	if (result.audioUrl) {
		embed.addFields({
			name: '🎵 Audio',
			value: `[Escuchar](${result.audioUrl})`,
		});
	}

	result.definitions.forEach((def, index) => {
		let valor = `**${def.type || 'definition'}:** ${def.definition}`;
		if (def.example) valor += `\n*Example: "${def.example}"*`;
		if (def.synonym) valor += `\n*Synonym: ${def.synonym}*`;

		embed.addFields({
			name: `Definición ${index + 1}`,
			value: valor,
			inline: false,
		});
	});

	if (result.synonyms.length > 0) {
		embed.addFields({
			name: '🔗 Sinónimos',
			value: result.synonyms.join(', '),
			inline: true,
		});
	}

	if (result.antonyms.length > 0) {
		embed.addFields({
			name: '❌ Antónimos',
			value: result.antonyms.join(', '),
			inline: true,
		});
	}

	if (result.origin) {
		embed.addFields({
			name: '📜 Origen',
			value: result.origin.substring(0, 200),
			inline: false,
		});
	}

	return embed;
}

module.exports = {
    FreeDictionary,
    RAE,
    Wiktionary,
	createEmbed,
	autoDetect,
};