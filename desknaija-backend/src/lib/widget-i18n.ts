/**
 * Widget localisation: baseline UI strings, supported locales and helpers to
 * resolve a locale + merged custom overrides from tenant widget settings.
 */

export const WIDGET_STRING_KEYS = [
  "title",
  "greeting",
  "subtitle",
  "prechatSub",
  "namePlaceholder",
  "emailPlaceholder",
  "messagePlaceholder",
  "startConversation",
  "continueAsGuest",
  "typeMessage",
  "endedMessage",
  "offline",
  "endChat",
  "newChat",
  "csatQuestion",
  "csatComment",
  "csatSubmit",
  "proactiveTitle",
  "proactiveText",
  "flowChoose",
  "handoff",
  "answerBotTitle",
  "askPlaceholder",
] as const;

export type WidgetStringKey = (typeof WIDGET_STRING_KEYS)[number];
export type WidgetStringMap = Record<WidgetStringKey, string>;

export type WidgetLocaleMeta = {
  code: string;
  label: string;
  dir: "ltr" | "rtl";
};

export const WIDGET_LOCALES: WidgetLocaleMeta[] = [
  { code: "en", label: "English", dir: "ltr" },
  { code: "fr", label: "Français", dir: "ltr" },
  { code: "pt", label: "Português", dir: "ltr" },
  { code: "ha", label: "Hausa", dir: "ltr" },
  { code: "yo", label: "Yorùbá", dir: "ltr" },
  { code: "ig", label: "Igbo", dir: "ltr" },
  { code: "sw", label: "Kiswahili", dir: "ltr" },
  { code: "ar", label: "العربية", dir: "rtl" },
];

const EN: WidgetStringMap = {
  title: "Chat with us",
  greeting: "Hi! How can we help?",
  subtitle: "We typically reply in a few minutes",
  prechatSub: "Tell us a little about yourself so we can help faster.",
  namePlaceholder: "Your name",
  emailPlaceholder: "Email address",
  messagePlaceholder: "How can we help? (optional)",
  startConversation: "Start conversation",
  continueAsGuest: "Continue as guest",
  typeMessage: "Type a message...",
  endedMessage: "This chat has ended.",
  offline:
    "We're offline right now. Leave a message and we'll get back to you.",
  endChat: "End chat",
  newChat: "New chat",
  csatQuestion: "How did we do?",
  csatComment: "Optional comment.",
  csatSubmit: "Submit rating",
  proactiveTitle: "Need a hand?",
  proactiveText: "Chat with us - we typically reply in a few minutes.",
  flowChoose: "Choose a topic to get started:",
  handoff: "Talk to an agent",
  answerBotTitle: "Quick answers",
  askPlaceholder: "Ask a question...",
};

export const WIDGET_BASE_STRINGS: Record<string, WidgetStringMap> = {
  en: EN,
  fr: {
    ...EN,
    title: "Discutons ensemble",
    greeting: "Bonjour ! Comment pouvons-nous vous aider ?",
    subtitle: "Nous répondons généralement en quelques minutes",
    prechatSub:
      "Dites-nous qui vous êtes pour que nous puissions vous aider plus vite.",
    namePlaceholder: "Votre nom",
    emailPlaceholder: "Adresse e-mail",
    messagePlaceholder: "Comment pouvons-nous vous aider ? (facultatif)",
    startConversation: "Démarrer la conversation",
    continueAsGuest: "Continuer en invité",
    typeMessage: "Écrivez un message...",
    endedMessage: "Cette conversation est terminée.",
    offline:
      "Nous sommes hors ligne. Laissez un message et nous vous répondrons.",
    endChat: "Terminer",
    newChat: "Nouvelle conversation",
    csatQuestion: "Comment avons-nous fait ?",
    csatComment: "Commentaire facultatif.",
    csatSubmit: "Envoyer la note",
    proactiveTitle: "Besoin d'aide ?",
    proactiveText: "Discutez avec nous - nous répondons en quelques minutes.",
    flowChoose: "Choisissez un sujet pour commencer :",
    handoff: "Parler à un agent",
    answerBotTitle: "Réponses rapides",
    askPlaceholder: "Posez une question...",
  },
  pt: {
    ...EN,
    title: "Fale conosco",
    greeting: "Olá! Como podemos ajudar?",
    subtitle: "Normalmente respondemos em alguns minutos",
    prechatSub: "Conte-nos um pouco sobre você para agilizarmos o atendimento.",
    namePlaceholder: "Seu nome",
    emailPlaceholder: "E-mail",
    messagePlaceholder: "Como podemos ajudar? (opcional)",
    startConversation: "Iniciar conversa",
    continueAsGuest: "Continuar como visitante",
    typeMessage: "Digite uma mensagem...",
    endedMessage: "Esta conversa foi encerrada.",
    offline:
      "Estamos offline no momento. Deixe uma mensagem e responderemos em breve.",
    endChat: "Encerrar",
    newChat: "Nova conversa",
    csatQuestion: "Como foi nosso atendimento?",
    csatComment: "Comentário opcional.",
    csatSubmit: "Enviar avaliação",
    proactiveTitle: "Precisa de ajuda?",
    proactiveText: "Fale conosco - respondemos em poucos minutos.",
    flowChoose: "Escolha um assunto para começar:",
    handoff: "Falar com um atendente",
    answerBotTitle: "Respostas rápidas",
    askPlaceholder: "Faça uma pergunta...",
  },
  ha: {
    ...EN,
    title: "Yi magana da mu",
    greeting: "Sannu! Yaya za mu taimake ka?",
    subtitle: "Muna amsawa a cikin 'yan mintoci",
    prechatSub: "Faɗa mana kaɗan game da kai don mu taimake ka da sauri.",
    namePlaceholder: "Sunanka",
    emailPlaceholder: "Adireshin imel",
    messagePlaceholder: "Yaya za mu taimake ka? (na zaɓi)",
    startConversation: "Fara tattaunawa",
    continueAsGuest: "Ci gaba a matsayin baƙo",
    typeMessage: "Rubuta saƙo...",
    endedMessage: "Wannan tattaunawar ta ƙare.",
    offline: "Ba mu kan layi a yanzu. Bar saƙo kuma za mu ba da amsa.",
    endChat: "Ƙare",
    newChat: "Sabuwar tattaunawa",
    csatQuestion: "Yaya muka yi?",
    csatComment: "Sharhi na zaɓi.",
    csatSubmit: "Aika ƙima",
    proactiveTitle: "Kana bukatar taimako?",
    proactiveText: "Yi magana da mu - muna amsawa cikin 'yan mintoci.",
    flowChoose: "Zaɓi batu don farawa:",
    handoff: "Yi magana da wakili",
    answerBotTitle: "Amsoshi masu sauri",
    askPlaceholder: "Yi tambaya...",
  },
  yo: {
    ...EN,
    title: "Bá wa ṣọ̀rọ̀",
    greeting: "Ẹ káàbọ̀! Báwo ni a lè ràn yín lọ́wọ́?",
    subtitle: "A máa ń dáhùn ní ìṣẹ́jú bíi mélòó kan",
    prechatSub: "Sọ díẹ̀ nípa yín kí a lè yára ràn yín lọ́wọ́.",
    namePlaceholder: "Orúkọ yín",
    emailPlaceholder: "Adírẹ́sì ímeèlì",
    messagePlaceholder: "Báwo ni a lè ràn yín lọ́wọ́? (àṣàyàn)",
    startConversation: "Bẹ̀rẹ̀ ìjíròrò",
    continueAsGuest: "Tẹ̀síwájú gẹ́gẹ́ bí àlejò",
    typeMessage: "Kọ ìfiránṣẹ́...",
    endedMessage: "Ìjíròrò yìí ti parí.",
    offline: "A kò sí lórí ìtàkùnnáà báyìí. Fi ìfiránṣẹ́ sílẹ̀, a ó dáhùn.",
    endChat: "Parí",
    newChat: "Ìjíròrò tuntun",
    csatQuestion: "Báwo ni a ṣe?",
    csatComment: "Àkíyèsí àṣàyàn.",
    csatSubmit: "Fi ìdíyelé ránṣẹ́",
    proactiveTitle: "Ṣé ẹ nílò ìrànlọ́wọ́?",
    proactiveText: "Bá wa ṣọ̀rọ̀ - a máa ń dáhùn ní ìṣẹ́jú mélòó kan.",
    flowChoose: "Yan kókó kan láti bẹ̀rẹ̀:",
    handoff: "Bá olùrànlọ́wọ́ sọ̀rọ̀",
    answerBotTitle: "Ìdáhùn kíákíá",
    askPlaceholder: "Bèèrè ìbéèrè...",
  },
  ig: {
    ...EN,
    title: "Kparịta anyị",
    greeting: "Ndeewo! Kedu ka anyị ga-esi nyere gị aka?",
    subtitle: "Anyị na-aza n'ime nkeji ole na ole",
    prechatSub:
      "Gwa anyị ntakịrị gbasara gị ka anyị wee nyere gị aka ngwa ngwa.",
    namePlaceholder: "Aha gị",
    emailPlaceholder: "Adreesị ozi-e",
    messagePlaceholder: "Kedu ka anyị ga-esi nyere gị aka? (nhọrọ)",
    startConversation: "Malite mkparịta ụka",
    continueAsGuest: "Gaa n'ihu dị ka ọbịa",
    typeMessage: "Dee ozi...",
    endedMessage: "Mkparịta ụka a agwụla.",
    offline: "Anyị anọghị n'ịntanetị ugbu a. Hapụ ozi, anyị ga-aza gị.",
    endChat: "Kwụsị",
    newChat: "Mkparịta ụka ọhụrụ",
    csatQuestion: "Kedu ka anyị mere?",
    csatComment: "Nkwupụta nhọrọ.",
    csatSubmit: "Zipu akara",
    proactiveTitle: "Ị chọrọ enyemaka?",
    proactiveText: "Kparịta anyị - anyị na-aza n'ime nkeji ole na ole.",
    flowChoose: "Họrọ isiokwu iji malite:",
    handoff: "Gwa onye ọrụ okwu",
    answerBotTitle: "Azịza ngwa ngwa",
    askPlaceholder: "Jụọ ajụjụ...",
  },
  sw: {
    ...EN,
    title: "Ongea nasi",
    greeting: "Habari! Tunawezaje kukusaidia?",
    subtitle: "Kwa kawaida tunajibu ndani ya dakika chache",
    prechatSub: "Tuambie kidogo kuhusu wewe ili tuweze kukusaidia haraka.",
    namePlaceholder: "Jina lako",
    emailPlaceholder: "Barua pepe",
    messagePlaceholder: "Tunawezaje kukusaidia? (hiari)",
    startConversation: "Anzisha mazungumzo",
    continueAsGuest: "Endelea kama mgeni",
    typeMessage: "Andika ujumbe...",
    endedMessage: "Mazungumzo haya yameisha.",
    offline: "Hatuko mtandaoni sasa hivi. Acha ujumbe nasi tutakujibu.",
    endChat: "Maliza",
    newChat: "Mazungumzo mapya",
    csatQuestion: "Tulifanyaje?",
    csatComment: "Maoni (hiari).",
    csatSubmit: "Wasilisha kiwango",
    proactiveTitle: "Unahitaji msaada?",
    proactiveText: "Ongea nasi - tunajibu ndani ya dakika chache.",
    flowChoose: "Chagua mada ili kuanza:",
    handoff: "Zungumza na wakala",
    answerBotTitle: "Majibu ya haraka",
    askPlaceholder: "Uliza swali...",
  },
  ar: {
    ...EN,
    title: "تحدث معنا",
    greeting: "مرحباً! كيف يمكننا مساعدتك؟",
    subtitle: "نرد عادةً خلال بضع دقائق",
    prechatSub: "أخبرنا قليلاً عن نفسك حتى نتمكن من مساعدتك بشكل أسرع.",
    namePlaceholder: "اسمك",
    emailPlaceholder: "البريد الإلكتروني",
    messagePlaceholder: "كيف يمكننا مساعدتك؟ (اختياري)",
    startConversation: "بدء المحادثة",
    continueAsGuest: "المتابعة كضيف",
    typeMessage: "اكتب رسالة...",
    endedMessage: "انتهت هذه المحادثة.",
    offline: "نحن غير متصلين حالياً. اترك رسالة وسنعاود التواصل معك.",
    endChat: "إنهاء",
    newChat: "محادثة جديدة",
    csatQuestion: "كيف كان أداؤنا؟",
    csatComment: "تعليق اختياري.",
    csatSubmit: "إرسال التقييم",
    proactiveTitle: "تحتاج مساعدة؟",
    proactiveText: "تحدث معنا - نرد عادةً خلال بضع دقائق.",
    flowChoose: "اختر موضوعاً للبدء:",
    handoff: "التحدث مع موظف",
    answerBotTitle: "إجابات سريعة",
    askPlaceholder: "اطرح سؤالاً...",
  },
};

export function isWidgetLocale(code: string): boolean {
  return WIDGET_LOCALES.some((l) => l.code === code);
}

export function widgetLocaleMeta(code: string): WidgetLocaleMeta {
  return WIDGET_LOCALES.find((l) => l.code === code) ?? WIDGET_LOCALES[0];
}

export function normalizeLocaleTag(value: string | null | undefined): string {
  if (!value) return "";
  const lower = value.trim().toLowerCase();
  const exact = WIDGET_LOCALES.find((l) => l.code === lower);
  if (exact) return exact.code;
  const base = lower.split(/[-_]/)[0];
  return WIDGET_LOCALES.find((l) => l.code === base)?.code ?? "";
}

export type WidgetI18nSettings = {
  defaultLocale?: string;
  enabledLocales?: string[];
  translations?: Record<string, Partial<WidgetStringMap>>;
};

export function normalizeI18nSettings(
  raw: WidgetI18nSettings | undefined | null,
): {
  defaultLocale: string;
  enabledLocales: string[];
  translations: Record<string, Partial<WidgetStringMap>>;
} {
  const def = normalizeLocaleTag(raw?.defaultLocale) || "en";
  const enabled = new Set<string>([def]);
  for (const code of raw?.enabledLocales ?? []) {
    const norm = normalizeLocaleTag(code);
    if (norm) enabled.add(norm);
  }
  const translations: Record<string, Partial<WidgetStringMap>> = {};
  for (const [locale, map] of Object.entries(raw?.translations ?? {})) {
    const norm = normalizeLocaleTag(locale);
    if (!norm || !map || typeof map !== "object") continue;
    const clean: Partial<WidgetStringMap> = {};
    for (const key of WIDGET_STRING_KEYS) {
      const val = (map as Record<string, unknown>)[key];
      if (typeof val === "string" && val.trim())
        clean[key] = val.trim().slice(0, 500);
    }
    translations[norm] = clean;
  }
  return {
    defaultLocale: def,
    enabledLocales: WIDGET_LOCALES.map((l) => l.code).filter((c) =>
      enabled.has(c),
    ),
    translations,
  };
}

export function resolveWidgetStrings(
  locale: string,
  i18n: { translations?: Record<string, Partial<WidgetStringMap>> },
): WidgetStringMap {
  const base = WIDGET_BASE_STRINGS[locale] ?? EN;
  const custom = i18n.translations?.[locale] ?? {};
  return { ...EN, ...base, ...custom };
}

/** Pick the visitor locale from an explicit request, then Accept-Language, then default. */
export function pickWidgetLocale(opts: {
  requested?: string | null;
  acceptLanguage?: string | null;
  i18n: { defaultLocale: string; enabledLocales: string[] };
}): string {
  const enabled = new Set(opts.i18n.enabledLocales);
  const requested = normalizeLocaleTag(opts.requested);
  if (requested && enabled.has(requested)) return requested;
  const header = opts.acceptLanguage ?? "";
  for (const part of header.split(",")) {
    const code = normalizeLocaleTag(part.split(";")[0]);
    if (code && enabled.has(code)) return code;
  }
  return opts.i18n.defaultLocale;
}
