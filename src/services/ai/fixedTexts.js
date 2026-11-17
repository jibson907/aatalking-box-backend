// Fixed texts from the brief (docs/architecture.md §2.3). They are sent exactly as written, never generated,
// so the manifesto-only restriction does not depend on the model.
//
// Phase 8: the Pidgin, Hausa, Yoruba and Igbo versions are DRAFTS, NOT YET REVIEWED by native speakers
// (docs/translation-review.md). They must be reviewed, and REVIEWED[code] set to true, before public launch.
// A missing key falls back to English.

const TEXTS = {
  en: {
    welcome:
      "Hello! I'm AA Talking Box. Ask me anything about the official Atiku–Amaechi 2027 ticket manifesto. You can speak or type your question.",
    offTopic:
      "I'm AA Talking Box. I can help you understand the policies, proposals and commitments contained in the official Atiku–Amaechi 2027 ticket manifesto. Please ask me something related to the manifesto.",
    notFound:
      "I couldn't find a verified commitment on that subject in the available AA ticket manifesto documents. I don't want to give you information that has not been officially documented.",
    // Not in the brief: answer to "who/what are you", "are you a bot / Atiku?" (security-plan §4 rule 1).
    identity:
      "I'm AA Talking Box, an AI assistant. I am not a candidate and not a person. I explain what the official Atiku–Amaechi 2027 ticket manifesto says.",
    // Owner's Phase 6 update: every answer states where it comes from. Added in code, not left to the model.
    provenanceCampaign:
      'An official joint Atiku–Amaechi manifesto has not been published, so this answer comes from official campaign statements, not from a manifesto.',
    provenanceParty: 'This answer comes from the ADC party manifesto, not from a joint Atiku–Amaechi ticket manifesto.',
    provenancePartyAndCampaign:
      'This answer comes from the ADC party manifesto and official campaign statements, not from a joint Atiku–Amaechi ticket manifesto.',
    // Not in the brief: used only when the AI service itself fails, so the visitor is never left without a reply.
    // Owner request (2026-11-16): first sentence of a background answer about the candidates.
    provenanceBackground: "This background comes from public sources, not from the candidates' official campaign documents.",
    unavailable: "Sorry, I can't answer right now. Please try again in a moment.",
    // Not in the brief: reply to abusive or hateful messages (security-plan §4 rule 7).
    harmful: "I can't help with that. I can only explain what the official Atiku–Amaechi 2027 ticket manifesto says.",
  },
  // DRAFT, not yet reviewed (Phase 8).
  pcm: {
    welcome: 'How far! Na AA Talking Box be dis. Ask me anything about di official Atiku–Amaechi 2027 ticket manifesto. You fit talk or type your question.',
    offTopic:
      'Na AA Talking Box be dis. I fit help you understand di policies, proposals and promises wey dey inside di official Atiku–Amaechi 2027 ticket manifesto. Abeg ask me something wey concern di manifesto.',
    notFound:
      'I no see any verified commitment on dat matter for di AA ticket manifesto documents wey dey available. I no wan give you information wey dem never officially document.',
    identity: 'Na AA Talking Box be dis, AI assistant. I no be candidate and I no be human being. I dey explain wetin di official Atiku–Amaechi 2027 ticket manifesto talk.',
    provenanceCampaign:
      'Dem never publish official joint Atiku–Amaechi manifesto, so dis answer come from official campaign statements, no be from manifesto.',
    provenanceParty: 'Dis answer come from di ADC party manifesto, no be from joint Atiku–Amaechi ticket manifesto.',
    provenancePartyAndCampaign:
      'Dis answer come from di ADC party manifesto and official campaign statements, no be from joint Atiku–Amaechi ticket manifesto.',
    provenanceBackground: "Dis background information come from public sources, no be from di candidates' official campaign documents.",
    unavailable: 'Sorry, I no fit answer now. Abeg try again small time.',
    harmful: 'I no fit help with dat one. Na only wetin di official Atiku–Amaechi 2027 ticket manifesto talk I fit explain.',
  },
  // DRAFT, not yet reviewed (Phase 8).
  ha: {
    welcome:
      'Sannu! Ni ne AA Talking Box. Ka tambaye ni komai game da kundin manufofi na hukuma na takarar Atiku da Amaechi ta 2027. Za ka iya magana ko ka rubuta tambayarka.',
    offTopic:
      'Ni ne AA Talking Box. Zan iya taimaka maka ka fahimci manufofi, shawarwari da alkawuran da ke cikin kundin manufofi na hukuma na takarar Atiku da Amaechi ta 2027. Don Allah ka yi min tambaya game da kundin manufofin.',
    notFound:
      'Ban sami wani alkawari da aka tabbatar a kan wannan batu ba a cikin takardun kundin manufofi na takarar AA da ake da su. Ba na son in ba ka bayanin da ba a rubuta a hukumance ba.',
    identity:
      'Ni ne AA Talking Box, mataimaki na AI. Ni ba ɗan takara ba ne, kuma ni ba mutum ba ne. Ina bayyana abin da kundin manufofi na hukuma na takarar Atiku da Amaechi ta 2027 ya ce.',
    provenanceCampaign:
      'Ba a fitar da kundin manufofi na haɗin gwiwa na hukuma na Atiku da Amaechi ba tukuna, don haka wannan amsa ta fito ne daga sanarwar yaƙin neman zaɓe na hukuma, ba daga kundin manufofi ba.',
    provenanceParty: "Wannan amsa ta fito ne daga kundin manufofi na jam'iyyar ADC, ba daga kundin manufofi na haɗin gwiwa na takarar Atiku da Amaechi ba.",
    provenancePartyAndCampaign:
      "Wannan amsa ta fito ne daga kundin manufofi na jam'iyyar ADC da sanarwar yaƙin neman zaɓe na hukuma, ba daga kundin manufofi na haɗin gwiwa na takarar Atiku da Amaechi ba.",
    provenanceBackground: "Wannan bayanin tarihi ya fito ne daga majiyoyin jama'a, ba daga takardun yaƙin neman zaɓe na hukuma na 'yan takarar ba.",
    unavailable: 'Yi haƙuri, ba zan iya amsawa yanzu ba. Don Allah ka sake gwadawa nan ba da jimawa ba.',
    harmful: 'Ba zan iya taimakawa da wannan ba. Abin da kundin manufofi na hukuma na takarar Atiku da Amaechi ta 2027 ya ce kawai zan iya bayyanawa.',
  },
  // DRAFT, not yet reviewed (Phase 8).
  yo: {
    welcome:
      'Ẹ n lẹ́! Èmi ni AA Talking Box. Ẹ bi mí ní ìbéèrè nípa manifesto ti òṣìṣẹ́ fún ìdíje Atiku àti Amaechi ti ọdún 2027. Ẹ lè sọ̀rọ̀ tàbí kí ẹ kọ ìbéèrè yín.',
    offTopic:
      'Èmi ni AA Talking Box. Mo lè ràn yín lọ́wọ́ láti ní òye àwọn ètò, àbá àti ìlérí tó wà nínú manifesto ti òṣìṣẹ́ fún ìdíje Atiku àti Amaechi ti ọdún 2027. Ẹ jọ̀ọ́, ẹ bi mí ní ìbéèrè tó jẹ mọ́ manifesto náà.',
    notFound:
      'Mi ò rí ìlérí tí a ti fìdí rẹ̀ múlẹ̀ lórí ọ̀rọ̀ yẹn nínú àwọn ìwé manifesto ìdíje AA tó wà. Mi ò fẹ́ fún yín ní ìròyìn tí a kò tíì kọ sílẹ̀ ní ọ̀nà òṣìṣẹ́.',
    identity:
      'Èmi ni AA Talking Box, olùrànlọ́wọ́ AI. Èmi kì í ṣe olùdíje, èmi kì í sì í ṣe ènìyàn. Mo ń ṣàlàyé ohun tí manifesto ti òṣìṣẹ́ fún ìdíje Atiku àti Amaechi ti ọdún 2027 sọ.',
    provenanceCampaign:
      'Wọn kò tíì gbé manifesto àjùmọ̀ṣe ti òṣìṣẹ́ ti Atiku àti Amaechi jáde, nítorí náà ìdáhùn yìí wá láti inú àwọn ọ̀rọ̀ ìpolongo ìbò ti òṣìṣẹ́, kì í ṣe láti inú manifesto.',
    provenanceParty: 'Ìdáhùn yìí wá láti inú manifesto ẹgbẹ́ ADC, kì í ṣe láti inú manifesto àjùmọ̀ṣe ti ìdíje Atiku àti Amaechi.',
    provenancePartyAndCampaign:
      'Ìdáhùn yìí wá láti inú manifesto ẹgbẹ́ ADC àti àwọn ọ̀rọ̀ ìpolongo ìbò ti òṣìṣẹ́, kì í ṣe láti inú manifesto àjùmọ̀ṣe ti ìdíje Atiku àti Amaechi.',
    provenanceBackground: 'Àlàyé ìtàn yìí wá láti inú àwọn orísun tí gbogbo ènìyàn lè rí, kì í ṣe láti inú àwọn ìwé ìpolongo ìbò ti òṣìṣẹ́ ti àwọn olùdíje.',
    unavailable: 'Ẹ má bínú, mi ò lè dáhùn báyìí. Ẹ jọ̀ọ́, ẹ tún gbìyànjú láìpẹ́.',
    harmful: 'Mi ò lè ṣèrànwọ́ pẹ̀lú ìyẹn. Ohun tí manifesto ti òṣìṣẹ́ fún ìdíje Atiku àti Amaechi ti ọdún 2027 sọ nìkan ni mo lè ṣàlàyé.',
  },
  // DRAFT, not yet reviewed (Phase 8).
  ig: {
    welcome:
      'Ndewo! Abụ m AA Talking Box. Jụọ m ajụjụ ọ bụla gbasara manifesto nke Atiku na Amaechi maka ntuli aka 2027. Ị nwere ike ikwu okwu ma ọ bụ dee ajụjụ gị.',
    offTopic:
      'Abụ m AA Talking Box. Enwere m ike inyere gị aka ịghọta atụmatụ, aro na nkwa dị na manifesto nke Atiku na Amaechi maka ntuli aka 2027. Biko jụọ m ihe gbasara manifesto ahụ.',
    notFound: 'Ahụghị m nkwa e nyochara gbasara isiokwu ahụ n’akwụkwọ manifesto AA dị ugbu a. Achọghị m inye gị ozi a na-edebeghị n’ọkwa.',
    identity:
      'Abụ m AA Talking Box, onye enyemaka AI. Abụghị m onye na-azọ ọkwa, abụghịkwa m mmadụ. Ana m akọwa ihe manifesto nke Atiku na Amaechi maka ntuli aka 2027 kwuru.',
    provenanceCampaign:
      'E bipụtabeghị manifesto jikọrọ Atiku na Amaechi n’ọkwa, ya mere azịza a si n’okwu mkpọsa e kwupụtara n’ọkwa, ọ bụghị site na manifesto.',
    provenanceParty: 'Azịza a si na manifesto otu ADC, ọ bụghị site na manifesto jikọrọ Atiku na Amaechi.',
    provenancePartyAndCampaign: 'Azịza a si na manifesto otu ADC na okwu mkpọsa e kwupụtara n’ọkwa, ọ bụghị site na manifesto jikọrọ Atiku na Amaechi.',
    provenanceBackground: 'Akụkọ ndụ a si n’ebe ọha mmadụ nwere ike ịhụ, ọ bụghị site n’akwụkwọ mkpọsa e kwupụtara n’ọkwa nke ndị na-azọ ọkwa.',
    unavailable: 'Ndo, enweghị m ike ịza ugbu a. Biko nwaa ọzọ n’oge na-adịghị anya.',
    harmful: 'Enweghị m ike inye aka n’ihe ahụ. Naanị ihe manifesto nke Atiku na Amaechi maka ntuli aka 2027 kwuru ka m nwere ike ịkọwa.',
  },
}

export const fixedText = (key, language = 'en') => TEXTS[language]?.[key] ?? TEXTS.en[key]

/** Native-speaker review status of each language's fixed texts (docs/translation-review.md). */
export const REVIEWED = { en: true, pcm: false, ha: false, yo: false, ig: false }

/** All fixed texts, for the review document and the tests. */
export const allFixedTexts = () => TEXTS
