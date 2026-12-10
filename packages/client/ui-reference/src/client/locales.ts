/** `reference` dictionaries for the unified `@` source and inline file navigation. */

import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Dictionary namespace owned by this plugin. */
export const NS = 'reference'

/**
 * Simplified Chinese dictionary (the key-set source of truth).
 *
 * The `time.*` bucket words are this namespace's own copy of the session-row
 * vocabulary: locale-owned copy keeps the words per plugin, while the
 * bucketing they name is the one shared {@link relativeTime} in ui-primitives.
 */
export const zh = {
  'menu.addToChat': '添加到对话',
  'menu.addToChatFailed': '无法添加文件，请返回对话后重试',
  'section.files': '文件与文件夹',
  'section.subagents': '子智能体',
  'section.sessions': '对话',
  'section.actions': '操作',
  'createImage.description': '根据提示词生成图像（@Create_Image）',
  'createPdf.description': '根据提示词创建 PDF 文档（@Create_PDF）',
  'createDocx.description': '根据提示词创建 Word 文档（@Create_Docx）',
  'createSheet.description': '根据提示词创建电子表格（@Create_Sheet）',
  'createSlides.description': '根据提示词创建演示文稿（@Create_Slides）',
  'createCanvas.description': '根据提示词创建可视化画布（@Create_Canvas）',
  'candidate.noCwd': '（无工作目录）',
  'crumb.root': '工作区',
  'fileOpen.title': '无法打开文件',
  'fileOpen.failed': '无法打开“{path}”，请重试或关闭此提示',
  'fileOpen.close': '关闭',
  'fileOpen.retry': '重试',
  'time.now': '刚刚',
  'time.minutes': '{n}分钟',
  'time.hours': '{n}小时',
  'time.days': '{n}天',
  'time.months': '{n}个月',
  'time.years': '{n}年',
} satisfies Record<string, string>

/** The reference namespace key union. */
export type ReferenceKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Reference menu and per-file navigation feedback. */
    reference: ReferenceKey
  }
}

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'menu.addToChat': 'Add to chat',
  'menu.addToChatFailed': 'Couldn’t add file. Return to the chat and try again.',
  'section.files': 'Files & folders',
  'section.subagents': 'Subagents',
  'section.sessions': 'Sessions',
  'section.actions': 'Actions',
  'createImage.description': 'Generate an image from your prompt (@Create_Image)',
  'createPdf.description': 'Create a PDF document from your prompt (@Create_PDF)',
  'createDocx.description': 'Create a Word (.docx) document from your prompt (@Create_Docx)',
  'createSheet.description': 'Create an Excel (.xlsx) spreadsheet from your prompt (@Create_Sheet)',
  'createSlides.description': 'Create PowerPoint (.pptx) slides from your prompt (@Create_Slides)',
  'createCanvas.description': 'Create an interactive visual canvas from your prompt (@Create_Canvas)',
  'candidate.noCwd': '(no cwd)',
  'crumb.root': 'Workspace',
  'fileOpen.title': 'Couldn’t open file',
  'fileOpen.failed': 'Couldn’t open “{path}”. Try again or close this message.',
  'fileOpen.close': 'Close',
  'fileOpen.retry': 'Retry',
  'time.now': 'now',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<ReferenceKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'menu.addToChat': 'チャットに追加',
  'menu.addToChatFailed': 'ファイルを追加できませんでした。チャットに戻って再試行してください。',
  'section.files': 'ファイルとフォルダ',
  'section.subagents': 'サブエージェント',
  'section.sessions': 'セッション',
  'section.actions': 'アクション',
  'createImage.description': 'プロンプトから画像を生成（@Create_Image）',
  'createPdf.description': 'プロンプトから PDF を作成（@Create_PDF）',
  'createDocx.description': 'プロンプトから Word 文書を作成（@Create_Docx）',
  'createSheet.description': 'プロンプトからスプレッドシートを作成（@Create_Sheet）',
  'createSlides.description': 'プロンプトからスライドを作成（@Create_Slides）',
  'createCanvas.description': 'プロンプトからビジュアルキャンバスを作成（@Create_Canvas）',
  'candidate.noCwd': '（cwdなし）',
  'crumb.root': 'ワークスペース',
  'fileOpen.title': 'ファイルを開けませんでした',
  'fileOpen.failed': '「{path}」を開けませんでした。再試行するか、このメッセージを閉じてください。',
  'fileOpen.close': '閉じる',
  'fileOpen.retry': '再試行',
  'time.now': '今',
  'time.minutes': '{n}分',
  'time.hours': '{n}時間',
  'time.days': '{n}日',
  'time.months': '{n}か月',
  'time.years': '{n}年',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'menu.addToChat': 'Añadir al chat',
  'menu.addToChatFailed': 'No se pudo añadir el archivo. Vuelve al chat e inténtalo de nuevo.',
  'section.files': 'Archivos y carpetas',
  'section.subagents': 'Subagentes',
  'section.sessions': 'Sesiones',
  'section.actions': 'Acciones',
  'createImage.description': 'Generar una imagen a partir de tu prompt (@Create_Image)',
  'createPdf.description': 'Crear un PDF a partir de tu prompt (@Create_PDF)',
  'createDocx.description': 'Crear un documento Word (.docx) a partir de tu prompt (@Create_Docx)',
  'createSheet.description': 'Crear una hoja de cálculo (.xlsx) a partir de tu prompt (@Create_Sheet)',
  'createSlides.description': 'Crear diapositivas (.pptx) a partir de tu prompt (@Create_Slides)',
  'createCanvas.description': 'Crear un lienzo visual interactivo a partir de tu prompt (@Create_Canvas)',
  'candidate.noCwd': '(sin cwd)',
  'crumb.root': 'Espacio de trabajo',
  'fileOpen.title': 'No se pudo abrir el archivo',
  'fileOpen.failed': 'No se pudo abrir "{path}". Inténtalo de nuevo o cierra este mensaje.',
  'fileOpen.close': 'Cerrar',
  'fileOpen.retry': 'Reintentar',
  'time.now': 'ahora',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'menu.addToChat': 'Ajouter au chat',
  'menu.addToChatFailed': 'Impossible d’ajouter le fichier. Revenez au chat et réessayez.',
  'section.files': 'Fichiers et dossiers',
  'section.subagents': 'Sous-agents',
  'section.sessions': 'Séances',
  'section.actions': 'Actions',
  'createImage.description': 'Générer une image à partir de votre prompt (@Create_Image)',
  'createPdf.description': 'Créer un PDF à partir de votre prompt (@Create_PDF)',
  'createDocx.description': 'Créer un document Word (.docx) à partir de votre prompt (@Create_Docx)',
  'createSheet.description': 'Créer une feuille de calcul (.xlsx) à partir de votre prompt (@Create_Sheet)',
  'createSlides.description': 'Créer des diapositives (.pptx) à partir de votre prompt (@Create_Slides)',
  'createCanvas.description': 'Créer un canevas visuel interactif à partir de votre prompt (@Create_Canvas)',
  'candidate.noCwd': '(pas de cwd)',
  'crumb.root': 'Espace de travail',
  'fileOpen.title': "Impossible d'ouvrir le fichier",
  'fileOpen.failed': "Impossible d'ouvrir \"{path}\". Réessayez ou fermez ce message.",
  'fileOpen.close': 'Fermer',
  'fileOpen.retry': 'Réessayer',
  'time.now': 'maintenant',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'menu.addToChat': 'Zum Chat hinzufügen',
  'menu.addToChatFailed': 'Datei konnte nicht hinzugefügt werden. Kehren Sie zum Chat zurück und versuchen Sie es erneut.',
  'section.files': 'Dateien und Ordner',
  'section.subagents': 'Subagenten',
  'section.sessions': 'Sitzungen',
  'section.actions': 'Aktionen',
  'createImage.description': 'Bild aus Prompt generieren (@Create_Image)',
  'createPdf.description': 'PDF-Dokument aus Prompt erstellen (@Create_PDF)',
  'createDocx.description': 'Word-Dokument (.docx) aus Prompt erstellen (@Create_Docx)',
  'createSheet.description': 'Tabelle (.xlsx) aus Prompt erstellen (@Create_Sheet)',
  'createSlides.description': 'Präsentation (.pptx) aus Prompt erstellen (@Create_Slides)',
  'createCanvas.description': 'Interaktiven Canvas aus Prompt erstellen (@Create_Canvas)',
  'candidate.noCwd': '(kein CWD)',
  'crumb.root': 'Arbeitsbereich',
  'fileOpen.title': 'Datei konnte nicht geöffnet werden',
  'fileOpen.failed': '„{path}“ konnte nicht geöffnet werden. Versuchen Sie es erneut oder schließen Sie diese Nachricht.',
  'fileOpen.close': 'Schließen',
  'fileOpen.retry': 'Erneut versuchen',
  'time.now': 'jetzt',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'menu.addToChat': 'Добавить в чат',
  'menu.addToChatFailed': 'Не удалось добавить файл. Вернитесь в чат и повторите попытку.',
  'section.files': 'Файлы и папки',
  'section.subagents': 'Субагенты',
  'section.sessions': 'Сессии',
  'section.actions': 'Действия',
  'createImage.description': 'Создать изображение по запросу (@Create_Image)',
  'createPdf.description': 'Создать PDF по запросу (@Create_PDF)',
  'createDocx.description': 'Создать документ Word (.docx) по запросу (@Create_Docx)',
  'createSheet.description': 'Создать таблицу (.xlsx) по запросу (@Create_Sheet)',
  'createSlides.description': 'Создать презентацию (.pptx) по запросу (@Create_Slides)',
  'createCanvas.description': 'Создать интерактивный холст по запросу (@Create_Canvas)',
  'candidate.noCwd': '(без КДВ)',
  'crumb.root': 'Рабочая область',
  'fileOpen.title': 'Не удалось открыть файл',
  'fileOpen.failed': 'Не удалось открыть «{path}». Попробуйте еще раз или закройте это сообщение.',
  'fileOpen.close': 'Закрыть',
  'fileOpen.retry': 'Повторить',
  'time.now': 'сейчас',
  'time.minutes': '{n}мин',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n}mo',
  'time.years': '{n}y',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'menu.addToChat': 'Adicionar ao chat',
  'menu.addToChatFailed': 'Não foi possível adicionar o arquivo. Volte ao chat e tente novamente.',
  'section.files': 'Arquivos e pastas',
  'section.subagents': 'Subagentes',
  'section.sessions': 'Sessões',
  'section.actions': 'Ações',
  'createImage.description': 'Gerar uma imagem a partir do seu prompt (@Create_Image)',
  'createPdf.description': 'Criar um PDF a partir do seu prompt (@Create_PDF)',
  'createDocx.description': 'Criar um documento Word (.docx) a partir do seu prompt (@Create_Docx)',
  'createSheet.description': 'Criar uma planilha (.xlsx) a partir do seu prompt (@Create_Sheet)',
  'createSlides.description': 'Criar slides (.pptx) a partir do seu prompt (@Create_Slides)',
  'createCanvas.description': 'Criar um canvas visual interativo a partir do seu prompt (@Create_Canvas)',
  'candidate.noCwd': '(sem cwd)',
  'crumb.root': 'Espaço de trabalho',
  'fileOpen.title': 'Não foi possível abrir o arquivo',
  'fileOpen.failed': 'Não foi possível abrir “{path}”. Tente novamente ou feche esta mensagem.',
  'fileOpen.close': 'Fechar',
  'fileOpen.retry': 'Tentar novamente',
  'time.now': 'agora',
  'time.minutes': '{n}min',
  'time.hours': '{n}h',
  'time.days': '{n}d',
  'time.months': '{n} mês',
  'time.years': '{n}s',
} satisfies Record<keyof typeof en, string>
