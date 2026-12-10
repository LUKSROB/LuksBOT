const { SlashCommandBuilder } = require('discord.js');
const { FreeDictionary, RAE, Wiktionary, createEmbed, autoDetect } = require('../../utils/functions/dictionary.js');

module.exports = {
	data: new SlashCommandBuilder()
		.setName('dictionary')
		.setDescription('Busca definiciones en un diccionario híbrido (Inglés/Español/Multiidioma)')
		.addStringOption(option =>
			option
				.setName('word')
				.setDescription('La palabra que deseas buscar')
				.setRequired(true)
		)
		.addStringOption(option =>
			option
				.setName('lang')
				.setDescription('Idioma (en, es, auto)')
				.addChoices(
					{ name: 'Inglés', value: 'en' },
					{ name: 'Español', value: 'es' },
					{ name: 'Auto (Detectar)', value: 'auto' }
				)
				.setRequired(false)
		)
        .addStringOption(option =>
            option
                .setName('description')
                .setDescription('idioma de la descripcion')
                .addChoices(
                    {name: 'Arabe', value: 'ar'}, //AR - Arabic
                    {name: 'Búlgaro', value: 'bg'}, //BG - Bulgarian
                    {name: 'Checo', value: 'cs'}, //CS - Czech
                    {name: 'Danés', value: 'da'}, //DA - Danish
                    {name: 'Alemán', value: 'de'}, //DE - German
                    {name: 'Griego', value: 'el'}, //EL - Greek
                    {name: 'Inglés (Británico)', value: 'en-GB'}, //EN-GB - English (British)
                    {name: 'Inglés (Americano)', value: 'en-US'}, //EN-US - English (American)
                    {name: 'Español', value: 'es'}, //ES - Spanish
                    {name: 'Finlandés', value: 'fi'}, //FI - Finnish
                    {name: 'Francés', value: 'fr'}, //FR - French
                    {name: 'Indonesio', value: 'id'}, //ID - Indonesian
                    {name: 'Italiano', value: 'it'}, //IT - Italian
                    {name: 'Japonés', value: 'ja'}, //JA - Japanese
                    {name: 'Coreano', value: 'ko'}, //KO - Korean
                    {name: 'Noruego (Bokmål)', value: 'nb'}, //NB - Norwegian Bokmål
                    {name: 'Neerlandés', value: 'nl'}, //NL - Dutch
                    {name: 'Polaco', value: 'pl'}, //PL - Polish
                    {name: 'Portugués (Brasileño)', value: 'pt-BR'}, //PT-BR - Portuguese (Brazilian)
                    {name: 'Portugués (Europeo)', value: 'pt-PT'}, //PT-PT - Portuguese (European)
                    {name: 'Ruso', value: 'ru'}, //RU - Russian
                    {name: 'Sueco', value: 'sv'}, //SV - Swedish
                    {name: 'Turco', value: 'tr'}, //TR - Turkish
                    {name: 'Ucraniano', value: 'uk'}, //UK - Ukrainian
                    {name: 'Chino', value: 'zh'}, //ZH - Chinese (unspecified variant for backward compatibility; please select ZH-HANS or ZH-HANT instead)
                )
                .setRequired(false)
        ),

	execute: async (interaction) => {
		await interaction.deferReply();

		const word = interaction.options.getString('word').trim().toLowerCase();
		const langSelect = interaction.options.getString('lang') || 'auto';
        const langDesc = interaction.options.getString('description') || null;
        let translator;

        if (langDesc) {
            translator = typeof interaction.client.getTranslator === 'function'
                ? interaction.client.getTranslator()
                : interaction.client.translator;

            if (!translator) {
                throw new Error('DeepL translator is not available');
            }
        }

		if (!word || word.length < 2) {
			return interaction.editReply('❌ La palabra debe tener al menos 2 caracteres.');
		}

		try {
			let response = null;

			const lang = langSelect === 'auto' ? autoDetect(word) : langSelect;

			if (lang === 'es') {
				response = await RAE(word);
				if (!response) {
					response = await Wiktionary(word, 'es');
				}
			} else if (lang === 'en') {
				response = await FreeDictionary(word);
				if (!response) {
					response = await Wiktionary(word, 'en');
				}
			} else {
				response = await Wiktionary(word, lang);
			}

			if (!response) {
				return interaction.editReply(
					`No se encontró la palabra "${word}" en el diccionario. Intenta con otra palabra.`
				);
			}

            if (langDesc && translator) {
                const SEP = '\n__DICT_SPLIT__\n';
                const toText = (value) => {
                    if (Array.isArray(value)) {
                        return value.map(v => (typeof v === 'string' ? v : v?.text || '')).join('');
                    }
                    return typeof value === 'string' ? value : value?.text || '';
                };

                const typesJoined = response.definitions.map(d => d.type || '').join(SEP);
                const defsJoined = response.definitions.map(d => d.definition || '').join(SEP);

                const translatedTypesRaw = await translator.translateText(typesJoined, null, langDesc);
                const translatedDefsRaw = await translator.translateText(defsJoined, null, langDesc);

                const translatedTypes = toText(translatedTypesRaw).split(SEP);
                const translatedDefs = toText(translatedDefsRaw).split(SEP);

                response.definitions = response.definitions.map((d, i) => ({
                    type: translatedTypes[i] || d.type || '',
                    definition: translatedDefs[i] || d.definition || '',
                    example: d.example || null,
                    synonym: d.synonyms?.[0] || null,
                }));
            }

			const embed = createEmbed(response, word, lang);
			return interaction.editReply({ embeds: [embed] });
		} catch (error) {
			console.error('[Dictionary Error]:', error.message);
			return interaction.editReply(
				`❌ Error al buscar la palabra. Intenta más tarde.\n\`${error.message}\``
			);
		}
	},

};