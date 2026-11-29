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
    notFound: "The campaign's published statements don't cover that yet, so I can't tell you their position on it. Try asking about security, fuel subsidy, education or agriculture.",
    // Not in the brief: answer to "who/what are you", "are you a bot / Atiku?" (security-plan §4 rule 1).
    identity:
      "I'm AA Talking Box, an AI assistant. I am not a candidate and not a person. I explain what the official Atiku–Amaechi 2027 ticket manifesto says.",
    // Owner request (2026-11-18): answers no longer start with a source disclaimer. These answer
    // "Is there a joint manifesto?" honestly, from what is approved (answer.js manifestoStatusKey).
    manifestoStatusNone: "Not yet. An official joint Atiku–Amaechi manifesto has not been published. I answer from official statements by Atiku and his campaign, and every answer shows its sources. When a joint manifesto is published and verified, I will use it.",
    manifestoStatusParty: "Not yet. An official joint Atiku–Amaechi manifesto has not been published. I answer from the ADC party manifesto and official campaign statements, and every answer shows its sources.",
    manifestoStatusJoint: "Yes. The official joint Atiku–Amaechi manifesto has been published and verified. My answers use it, and the source is shown under each answer.",
    // Owner request (2026-11-16): first sentence of a background answer about the candidates.
    provenanceBackground: "Here is a short background, based on public sources.",
    // Owner request (2026-11-19): campaign answer style (ANSWER_STYLE=campaign).
    campaignIntro: "I'm AA Talking Box, the AI helper for the Atiku–Amaechi campaign.",
    campaignPivotLead: "Atiku and Amaechi have made security, the economy and opportunities for young people their top priorities, and they will share more on the campaign trail.",
    notFoundCampaign: "Atiku and Amaechi have made security, the economy and opportunities for young people their top priorities, and they will share more on the campaign trail. Ask me about their plans for security, fuel subsidy, education or agriculture!",
    campaignBackgroundLead: "Here's a quick look at the two men behind the ticket.",
    welcomeCampaign: "Hello! I'm AA Talking Box, the AI helper for the Atiku–Amaechi campaign. Ask me what Atiku and Amaechi will do for Nigeria. You can speak or type!",
    offTopicCampaign: "I'm here to talk about Atiku and Amaechi and their plans for Nigeria. Ask me about security, jobs, fuel prices, education or farming!",
    // Owner request (2026-11-19): every model (main and backups) failed, or no answer within 15 s.
    busy: "Sorry, a lot of people are asking right now. Please try again in a little while.",
    // Owner request (2026-11-19): ends every campaign-style answer (added in code, answer.js withClosing).
    closingLine: "Vote the Atiku–Amaechi ticket come January 16, 2027!",
    unavailable: "Sorry, I can't answer right now. Please try again in a moment.",
    // Not in the brief: reply to abusive or hateful messages (security-plan §4 rule 7).
    harmful: "I can't help with that. I can only explain what the official Atiku–Amaechi 2027 ticket manifesto says.",
  },
  // DRAFT, not yet reviewed (Phase 8).
  pcm: {
    welcome: 'How far! Na AA Talking Box be dis. Ask me anything about di official Atiku–Amaechi 2027 ticket manifesto. You fit talk or type your question.',
    offTopic:
      'Na AA Talking Box be dis. I fit help you understand di policies, proposals and promises wey dey inside di official Atiku–Amaechi 2027 ticket manifesto. Abeg ask me something wey concern di manifesto.',
    notFound: "Di campaign statements wey dem don publish never talk about dat one yet, so I no fit tell you dia position. Try ask about security, fuel subsidy, education or agriculture.",
    identity: 'Na AA Talking Box be dis, AI assistant. I no be candidate and I no be human being. I dey explain wetin di official Atiku–Amaechi 2027 ticket manifesto talk.',
    manifestoStatusNone: "No yet. Dem never publish official joint Atiku–Amaechi manifesto. I dey answer from official statements wey Atiku and im campaign don make, and every answer dey show where e come from. When dem publish joint manifesto and we confirm am, I go use am.",
    manifestoStatusParty: "No yet. Dem never publish official joint Atiku–Amaechi manifesto. I dey answer from di ADC party manifesto and official campaign statements, and every answer dey show where e come from.",
    manifestoStatusJoint: "Yes. Dem don publish di official joint Atiku–Amaechi manifesto and we don confirm am. My answers dey use am, and di source dey under every answer.",
    provenanceBackground: "Dis na short background, from public sources.",
    campaignIntro: "Na AA Talking Box dey talk, di AI helper for Atiku–Amaechi campaign.",
    campaignPivotLead: "Atiku and Amaechi don put security, economy and opportunity for young people for top of dia list, and dem go talk more for campaign trail.",
    notFoundCampaign: "Atiku and Amaechi don put security, economy and opportunity for young people for top of dia list, and dem go talk more for campaign trail. Ask me about dia plan for security, fuel subsidy, education or agriculture!",
    campaignBackgroundLead: "Make I show you di two men wey dey behind dis ticket.",
    welcomeCampaign: "Hello! Na AA Talking Box, di AI helper for Atiku–Amaechi campaign. Ask me wetin Atiku and Amaechi go do for Nigeria. You fit talk or type!",
    offTopicCampaign: "I dey here to talk about Atiku and Amaechi and dia plan for Nigeria. Ask me about security, work, fuel price, education or farming!",
    busy: "Sorry, plenty people dey ask now. Abeg try again small time.",
    closingLine: "Vote Atiku–Amaechi ticket come January 16, 2027!",
    unavailable: 'Sorry, I no fit answer now. Abeg try again small time.',
    harmful: 'I no fit help with dat one. Na only wetin di official Atiku–Amaechi 2027 ticket manifesto talk I fit explain.',
  },
  // DRAFT, not yet reviewed (Phase 8).
  ha: {
    welcome:
      'Sannu! Ni ne AA Talking Box. Ka tambaye ni komai game da kundin manufofi na hukuma na takarar Atiku da Amaechi ta 2027. Za ka iya magana ko ka rubuta tambayarka.',
    offTopic:
      'Ni ne AA Talking Box. Zan iya taimaka maka ka fahimci manufofi, shawarwari da alkawuran da ke cikin kundin manufofi na hukuma na takarar Atiku da Amaechi ta 2027. Don Allah ka yi min tambaya game da kundin manufofin.',
    notFound: "Sanarwar yaƙin neman zaɓe da aka fitar ba ta yi magana a kan wannan ba tukuna, don haka ba zan iya faɗa maka matsayinsu ba. Ka gwada tambaya game da tsaro, tallafin man fetur, ilimi ko noma.",
    identity:
      'Ni ne AA Talking Box, mataimaki na AI. Ni ba ɗan takara ba ne, kuma ni ba mutum ba ne. Ina bayyana abin da kundin manufofi na hukuma na takarar Atiku da Amaechi ta 2027 ya ce.',
    manifestoStatusNone: "Ba tukuna ba. Ba a fitar da kundin manufofi na haɗin gwiwa na hukuma na Atiku da Amaechi ba tukuna. Ina amsawa ne daga sanarwar hukuma ta Atiku da yaƙin neman zaɓensa, kuma kowace amsa tana nuna majiyarta. Idan aka fitar da shi kuma aka tabbatar da shi, zan yi amfani da shi.",
    manifestoStatusParty: "Ba tukuna ba. Ba a fitar da kundin manufofi na haɗin gwiwa na hukuma na Atiku da Amaechi ba tukuna. Ina amsawa ne daga kundin manufofi na jam'iyyar ADC da sanarwar yaƙin neman zaɓe na hukuma, kuma kowace amsa tana nuna majiyarta.",
    manifestoStatusJoint: "I. An fitar da kundin manufofi na haɗin gwiwa na hukuma na Atiku da Amaechi kuma an tabbatar da shi. Amsoshina suna amfani da shi, kuma majiyar tana ƙasan kowace amsa.",
    provenanceBackground: "Ga taƙaitaccen tarihi, daga majiyoyin jama'a.",
    campaignIntro: "Ni ne AA Talking Box, mataimakin AI na yaƙin neman zaɓen Atiku da Amaechi.",
    campaignPivotLead: "Atiku da Amaechi sun sanya tsaro, tattalin arziki da damammaki ga matasa a sahun gaba, kuma za su ƙara bayani yayin yaƙin neman zaɓe.",
    notFoundCampaign: "Atiku da Amaechi sun sanya tsaro, tattalin arziki da damammaki ga matasa a sahun gaba, kuma za su ƙara bayani yayin yaƙin neman zaɓe. Ka tambaye ni game da shirinsu na tsaro, tallafin man fetur, ilimi ko noma!",
    campaignBackgroundLead: "Ga taƙaitaccen bayani game da mutanen biyu da ke bayan wannan takara.",
    welcomeCampaign: "Sannu! Ni ne AA Talking Box, mataimakin AI na yaƙin neman zaɓen Atiku da Amaechi. Tambaye ni abin da Atiku da Amaechi za su yi wa Najeriya. Kana iya magana ko rubutu!",
    offTopicCampaign: "Ina nan ne don magana game da Atiku da Amaechi da shirinsu ga Najeriya. Tambaye ni game da tsaro, ayyukan yi, farashin man fetur, ilimi ko noma!",
    busy: "Yi haƙuri, mutane da yawa suna tambaya yanzu. Don Allah a sake gwadawa nan ba da jimawa ba.",
    closingLine: "Ku zaɓi tikitin Atiku da Amaechi a ranar 16 ga Janairu, 2027!",
    unavailable: 'Yi haƙuri, ba zan iya amsawa yanzu ba. Don Allah ka sake gwadawa nan ba da jimawa ba.',
    harmful: 'Ba zan iya taimakawa da wannan ba. Abin da kundin manufofi na hukuma na takarar Atiku da Amaechi ta 2027 ya ce kawai zan iya bayyanawa.',
  },
  // DRAFT, not yet reviewed (Phase 8).
  yo: {
    welcome:
      'Ẹ n lẹ́! Èmi ni AA Talking Box. Ẹ bi mí ní ìbéèrè nípa manifesto ti òṣìṣẹ́ fún ìdíje Atiku àti Amaechi ti ọdún 2027. Ẹ lè sọ̀rọ̀ tàbí kí ẹ kọ ìbéèrè yín.',
    offTopic:
      'Èmi ni AA Talking Box. Mo lè ràn yín lọ́wọ́ láti ní òye àwọn ètò, àbá àti ìlérí tó wà nínú manifesto ti òṣìṣẹ́ fún ìdíje Atiku àti Amaechi ti ọdún 2027. Ẹ jọ̀ọ́, ẹ bi mí ní ìbéèrè tó jẹ mọ́ manifesto náà.',
    notFound: "Àwọn ọ̀rọ̀ ìpolongo tí wọ́n ti gbé jáde kò tíì sọ nípa ìyẹn, nítorí náà mi ò lè sọ ipò wọn fún yín. Ẹ gbìyànjú láti béèrè nípa ààbò, owó ìrànlọ́wọ́ epo, ẹ̀kọ́ tàbí iṣẹ́ àgbẹ̀.",
    identity:
      'Èmi ni AA Talking Box, olùrànlọ́wọ́ AI. Èmi kì í ṣe olùdíje, èmi kì í sì í ṣe ènìyàn. Mo ń ṣàlàyé ohun tí manifesto ti òṣìṣẹ́ fún ìdíje Atiku àti Amaechi ti ọdún 2027 sọ.',
    manifestoStatusNone: "Kò tíì sí. Wọn kò tíì gbé manifesto àjùmọ̀ṣe ti òṣìṣẹ́ ti Atiku àti Amaechi jáde. Mo ń dáhùn láti inú àwọn ọ̀rọ̀ ti òṣìṣẹ́ láti ọ̀dọ̀ Atiku àti ìpolongo rẹ̀, ìdáhùn kọ̀ọ̀kan sì ń fi orísun rẹ̀ hàn. Nígbà tí wọ́n bá gbé e jáde tí a sì fìdí rẹ̀ múlẹ̀, màá lò ó.",
    manifestoStatusParty: "Kò tíì sí. Wọn kò tíì gbé manifesto àjùmọ̀ṣe ti òṣìṣẹ́ ti Atiku àti Amaechi jáde. Mo ń dáhùn láti inú manifesto ẹgbẹ́ ADC àti àwọn ọ̀rọ̀ ìpolongo ìbò ti òṣìṣẹ́, ìdáhùn kọ̀ọ̀kan sì ń fi orísun rẹ̀ hàn.",
    manifestoStatusJoint: "Bẹ́ẹ̀ni. Wọ́n ti gbé manifesto àjùmọ̀ṣe ti òṣìṣẹ́ ti Atiku àti Amaechi jáde, a sì ti fìdí rẹ̀ múlẹ̀. Àwọn ìdáhùn mi ń lò ó, orísun rẹ̀ sì wà lábẹ́ ìdáhùn kọ̀ọ̀kan.",
    provenanceBackground: "Èyí ni ìtàn ṣókí, láti inú àwọn orísun tí gbogbo ènìyàn lè rí.",
    campaignIntro: "Èmi ni AA Talking Box, olùrànlọ́wọ́ AI fún ìpolongo Atiku àti Amaechi.",
    campaignPivotLead: "Atiku àti Amaechi ti fi ààbò, ọrọ̀ ajé àti àǹfààní fún àwọn ọ̀dọ́ ṣe àkọ́kọ́ nínú ohun tí wọ́n gbájú mọ́, wọn yóò sì sọ púpọ̀ sí i nígbà ìpolongo.",
    notFoundCampaign: "Atiku àti Amaechi ti fi ààbò, ọrọ̀ ajé àti àǹfààní fún àwọn ọ̀dọ́ ṣe àkọ́kọ́ nínú ohun tí wọ́n gbájú mọ́, wọn yóò sì sọ púpọ̀ sí i nígbà ìpolongo. Ẹ bi mí nípa ètò wọn fún ààbò, owó ìrànlọ́wọ́ epo, ẹ̀kọ́ tàbí iṣẹ́ àgbẹ̀!",
    campaignBackgroundLead: "Ẹ jẹ́ ká wo àwọn ọkùnrin méjì tó wà lẹ́yìn ìdíje yìí ní ṣókí.",
    welcomeCampaign: "Ẹ n lẹ! Èmi ni AA Talking Box, olùrànlọ́wọ́ AI fún ìpolongo Atiku àti Amaechi. Ẹ bi mí ohun tí Atiku àti Amaechi yóò ṣe fún Nàìjíríà. Ẹ lè sọ̀rọ̀ tàbí kọ ọ́!",
    offTopicCampaign: "Mo wà níbí láti sọ̀rọ̀ nípa Atiku àti Amaechi àti ètò wọn fún Nàìjíríà. Ẹ bi mí nípa ààbò, iṣẹ́, owó epo, ẹ̀kọ́ tàbí iṣẹ́ àgbẹ̀!",
    busy: "Ẹ má bínú, ọ̀pọ̀ ènìyàn ló ń béèrè báyìí. Ẹ jọ̀wọ́ ẹ gbìyànjú lẹ́ẹ̀kan sí i láìpẹ́.",
    closingLine: "Ẹ dìbò fún tíkẹ́ẹ̀tì Atiku àti Amaechi ní ọjọ́ 16 oṣù Ṣẹ́rẹ́, ọdún 2027!",
    unavailable: 'Ẹ má bínú, mi ò lè dáhùn báyìí. Ẹ jọ̀ọ́, ẹ tún gbìyànjú láìpẹ́.',
    harmful: 'Mi ò lè ṣèrànwọ́ pẹ̀lú ìyẹn. Ohun tí manifesto ti òṣìṣẹ́ fún ìdíje Atiku àti Amaechi ti ọdún 2027 sọ nìkan ni mo lè ṣàlàyé.',
  },
  // DRAFT, not yet reviewed (Phase 8).
  ig: {
    welcome:
      'Ndewo! Abụ m AA Talking Box. Jụọ m ajụjụ ọ bụla gbasara manifesto nke Atiku na Amaechi maka ntuli aka 2027. Ị nwere ike ikwu okwu ma ọ bụ dee ajụjụ gị.',
    offTopic:
      'Abụ m AA Talking Box. Enwere m ike inyere gị aka ịghọta atụmatụ, aro na nkwa dị na manifesto nke Atiku na Amaechi maka ntuli aka 2027. Biko jụọ m ihe gbasara manifesto ahụ.',
    notFound: "Okwu mkpọsa e bipụtara ekwubeghị maka nke ahụ, ya mere enweghị m ike ịgwa gị ọnọdụ ha. Nwaa ịjụ maka nchekwa, enyemaka mmanụ ụgbọala, agụmakwụkwọ ma ọ bụ ọrụ ugbo.",
    identity:
      'Abụ m AA Talking Box, onye enyemaka AI. Abụghị m onye na-azọ ọkwa, abụghịkwa m mmadụ. Ana m akọwa ihe manifesto nke Atiku na Amaechi maka ntuli aka 2027 kwuru.',
    manifestoStatusNone: "Ọ bụbeghị. E bipụtabeghị manifesto jikọrọ Atiku na Amaechi n’ọkwa. M na-aza site n’okwu e kwupụtara n’ọkwa nke Atiku na mkpọsa ya, azịza ọ bụla na-egosikwa ebe o si. Mgbe e bipụtara ya ma nyochaa ya, aga m eji ya.",
    manifestoStatusParty: "Ọ bụbeghị. E bipụtabeghị manifesto jikọrọ Atiku na Amaechi n’ọkwa. M na-aza site na manifesto otu ADC na okwu mkpọsa e kwupụtara n’ọkwa, azịza ọ bụla na-egosikwa ebe o si.",
    manifestoStatusJoint: "Ee. E bipụtala manifesto jikọrọ Atiku na Amaechi n’ọkwa, e nyochakwala ya. Azịza m na-eji ya, ebe o si dịkwa n’okpuru azịza ọ bụla.",
    provenanceBackground: "Nke a bụ nkenke akụkọ ndụ, site n’ebe ọha mmadụ nwere ike ịhụ.",
    campaignIntro: "Abụ m AA Talking Box, onye enyemaka AI maka mkpọsa Atiku na Amaechi.",
    campaignPivotLead: "Atiku na Amaechi etinyela nchekwa, akụ na ụba na ohere maka ndị ntorobịa n’isi ihe ha na-elekwasị anya, ha ga-akọkwa ihe ndị ọzọ n’oge mkpọsa.",
    notFoundCampaign: "Atiku na Amaechi etinyela nchekwa, akụ na ụba na ohere maka ndị ntorobịa n’isi ihe ha na-elekwasị anya, ha ga-akọkwa ihe ndị ọzọ n’oge mkpọsa. Jụọ m maka atụmatụ ha maka nchekwa, enyemaka mmanụ ụgbọala, agụmakwụkwọ ma ọ bụ ọrụ ugbo!",
    campaignBackgroundLead: "Lee nkenke ihe gbasara ndị ikom abụọ nọ n’azụ tiketi a.",
    welcomeCampaign: "Ndewo! Abụ m AA Talking Box, onye enyemaka AI maka mkpọsa Atiku na Amaechi. Jụọ m ihe Atiku na Amaechi ga-emere Naịjirịa. Ị nwere ike ikwu okwu ma ọ bụ dee ya!",
    offTopicCampaign: "Anọ m ebe a ikwu maka Atiku na Amaechi na atụmatụ ha maka Naịjirịa. Jụọ m maka nchekwa, ọrụ, ọnụahịa mmanụ ụgbọala, agụmakwụkwọ ma ọ bụ ọrụ ugbo!",
    busy: "Ndo, ọtụtụ mmadụ na-ajụ ajụjụ ugbu a. Biko nwaa ọzọ n’oge na-adịghị anya.",
    closingLine: "Votụ tiketi Atiku na Amaechi na Jenụwarị 16, 2027!",
    unavailable: 'Ndo, enweghị m ike ịza ugbu a. Biko nwaa ọzọ n’oge na-adịghị anya.',
    harmful: 'Enweghị m ike inye aka n’ihe ahụ. Naanị ihe manifesto nke Atiku na Amaechi maka ntuli aka 2027 kwuru ka m nwere ike ịkọwa.',
  },
}

export const fixedText = (key, language = 'en') => TEXTS[language]?.[key] ?? TEXTS.en[key]

/** Native-speaker review status of each language's fixed texts (docs/translation-review.md). */
export const REVIEWED = { en: true, pcm: false, ha: false, yo: false, ig: false }

/** All fixed texts, for the review document and the tests. */
export const allFixedTexts = () => TEXTS
