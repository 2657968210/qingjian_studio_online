/*
 * i18n-studio.js — 图生视频工作室页面全量多语言（2026-12-01 定稿）。
 *
 * 机制：
 *   - 词条以「英文原文」为键（DOM 文本规范化：连续空白折叠、HTML 实体已解码），
 *     覆盖 index.html 静态文案、studio.js/recommend.js/studio_ext.js 动态文案、
 *     templates.json 的模板名/描述/分类、格式与运镜标签。
 *   - 翻译在「显示时」进行：MutationObserver 监听 DOM 变化，凡整段文本（或参数化
 *     模式）命中字典即替换；原始英文记在节点 __jpOrig 上，切换语言时按原文重译，
 *     业务脚本被动态覆盖时自动失效，不干扰数字/文件名/十六进制色等动态值。
 *   - toast/状态行（toast() 走 textContent）因此天然被翻译，无需侵入业务逻辑。
 *   - 语言键与 authcheck.js 共用 localStorage["jp_studio_lang"]（en/zh/fr/es/it/pt）。
 *   - 暴露 window.jpStudioMsg(s)（JS 侧显示时翻译）、window.__jpApplyStudioLang()。
 */
(function () {
  var LANGS = ["en", "zh", "fr", "es", "it", "pt"];
  function curLang() {
    try {
      var v = localStorage.getItem("jp_studio_lang") || "en";
      return LANGS.indexOf(v) >= 0 ? v : "en";
    } catch (e) { return "en"; }
  }

  /* 词条表：[en, zh, fr, es, it, pt] */
  var E = [
    /* ---- 步骤导航 ---- */
    ["01 / Choose template", "01 / 选择模板", "01 / Choisir un modèle", "01 / Elegir plantilla", "01 / Scegli il modello", "01 / Escolher modelo"],
    ["02 / Upload photos", "02 / 上传照片", "02 / Téléverser des photos", "02 / Subir fotos", "02 / Carica foto", "02 / Enviar fotos"],
    ["03 / Choose format", "03 / 选择格式", "03 / Choisir le format", "03 / Elegir formato", "03 / Scegli il formato", "03 / Escolher formato"],
    ["04 / Customize Your Video", "04 / 定制你的视频", "04 / Personnaliser votre vidéo", "04 / Personaliza tu vídeo", "04 / Personalizza il tuo video", "04 / Personalize seu vídeo"],
    ["05 / Generate video", "05 / 生成视频", "05 / Générer la vidéo", "05 / Generar vídeo", "05 / Genera il video", "05 / Gerar vídeo"],

    /* ---- 步骤 1 · 模板 ---- */
    ["Choose a Template", "选择模板", "Choisir un modèle", "Elegir una plantilla", "Scegli un modello", "Escolher um modelo"],
    ["Choose Your Video Template", "选择视频模板", "Choisissez le modèle de votre vidéo", "Elige la plantilla de tu vídeo", "Scegli il modello del video", "Escolha o modelo do seu vídeo"],
    ["Pick a style for your product video.", "为你的产品视频挑选一种风格。", "Choisissez un style pour votre vidéo produit.", "Elige un estilo para tu vídeo de producto.", "Scegli uno stile per il tuo video prodotto.", "Escolha um estilo para seu vídeo de produto."],
    ["Preview a template, then upload your product photos to create your video.", "先预览模板，再上传产品照片生成视频。", "Prévisualisez un modèle, puis téléversez vos photos produit pour créer votre vidéo.", "Previsualiza una plantilla y sube las fotos de tus productos para crear tu vídeo.", "Anteprima di un modello, poi carica le foto dei prodotti per creare il video.", "Visualize um modelo e envie as fotos dos produtos para criar seu vídeo."],
    ["Help Me Choose", "帮我选", "Aidez-moi à choisir", "Ayúdame a elegir", "Aiutami a scegliere", "Ajude-me a escolher"],
    ["Need help choosing?", "不知道怎么选？", "Besoin d'aide pour choisir ?", "¿Necesitas ayuda para elegir?", "Non sai quale scegliere?", "Precisa de ajuda para escolher?"],
    ["Not sure which template to choose? Upload your photos and we’ll recommend a style.", "不知道选哪个模板？上传照片，我们会为你推荐风格。", "Vous ne savez quel modèle choisir ? Téléversez vos photos et nous vous recommanderons un style.", "¿No sabes qué plantilla elegir? Sube tus fotos y te recomendaremos un estilo.", "Non sai quale modello scegliere? Carica le tue foto e ti consiglieremo uno stile.", "Não sabe qual modelo escolher? Envie suas fotos e recomendaremos um estilo."],
    ["We’ll suggest up to 3 matching templates based on what you upload. You can always pick a template yourself instead.", "会根据你上传的照片最多推荐 3 个匹配模板，你也可以自行选择。", "Nous suggérons jusqu'à 3 modèles adaptés selon vos fichiers. Vous pouvez toujours choisir un modèle vous-même.", "Sugeriremos hasta 3 plantillas compatibles según lo que subas. Siempre puedes elegir una plantilla tú mismo.", "Suggeriremo fino a 3 modelli adatti in base a ciò che carichi. Puoi sempre scegliere un modello da te.", "Sugeriremos até 3 modelos compatíveis com base no que você enviar. Você sempre pode escolher um modelo você mesmo."],
    ["Recommend Templates", "推荐模板", "Recommander des modèles", "Recomendar plantillas", "Consiglia modelli", "Recomendar modelos"],
    ["Recommend templates from my photos", "根据我的照片推荐模板", "Recommander des modèles d'après mes photos", "Recomendar plantillas según mis fotos", "Consiglia modelli dalle mie foto", "Recomendar modelos a partir das minhas fotos"],
    ["Pick a template first.", "请先选择模板。", "Choisissez d'abord un modèle.", "Primero elige una plantilla.", "Prima scegli un modello.", "Primeiro escolha um modelo."],
    ["Pick a template and add a photo first.", "请先选择模板并添加照片。", "Choisissez d'abord un modèle et ajoutez une photo.", "Primero elige una plantilla y añade una foto.", "Prima scegli un modello e aggiungi una foto.", "Primeiro escolha um modelo e adicione uma foto."],
    ["Search templates…", "搜索模板…", "Rechercher des modèles…", "Buscar plantillas…", "Cerca modelli…", "Pesquisar modelos…"],
    ["Template", "模板", "Modèle", "Plantilla", "Modello", "Modelo"],
    ["Back to Templates", "返回模板", "Retour aux modèles", "Volver a las plantillas", "Torna ai modelli", "Voltar para os modelos"],
    ["Next: Upload Photos", "下一步：上传照片", "Suivant : Téléverser des photos", "Siguiente: Subir fotos", "Avanti: Carica foto", "Próximo: Enviar fotos"],
    ["Click to preview", "点击预览", "Cliquer pour prévisualiser", "Clic para previsualizar", "Clicca per l'anteprima", "Clique para visualizar"],
    ["Template unavailable — please pick one in Step 1.", "模板不可用 — 请在第 1 步重新选择。", "Modèle indisponible — choisissez-en un à l'étape 1.", "Plantilla no disponible — elige una en el Paso 1.", "Modello non disponibile — scegline uno al Passo 1.", "Modelo indisponível — escolha um na Etapa 1."],
    ["Upload photos first.", "请先上传照片。", "Téléversez d'abord des photos.", "Primero sube fotos.", "Prima carica le foto.", "Primeiro envie fotos."],
    ["Upload photos first, then press Recommend Templates.", "请先上传照片，再点击推荐模板。", "Téléversez d'abord des photos, puis cliquez sur Recommander des modèles.", "Primero sube fotos y luego pulsa Recomendar plantillas.", "Prima carica le foto, poi premi Consiglia modelli.", "Primeiro envie fotos e depois clique em Recomendar modelos."],

    /* 推荐理由 / 徽标 */
    ["Top pick", "首选", "Choix n°1", "Primera opción", "Prima scelta", "Principal escolha"],
    ["Also good", "也不错", "Aussi bien", "También buena", "Anche buona", "Também boa"],
    ["Not suggested", "不推荐", "Non suggéré", "No sugerida", "Non consigliato", "Não recomendado"],
    ["Matches your purpose", "匹配你的用途", "Correspond à votre objectif", "Coincide con tu propósito", "Corrisponde al tuo scopo", "Corresponde ao seu objetivo"],
    ["Matches your wedding scene & colour story", "匹配你的婚礼场景与色彩故事", "Correspond à votre scène de mariage et à votre histoire de couleurs", "Combina con tu escena de boda e historia de color", "Abbina la tua scena di matrimonio e la storia dei colori", "Combina com sua cena de casamento e história de cores"],
    ["Made for close-up product showcases", "适合近距离产品展示", "Conçue pour les vitrines produits en gros plan", "Hecha para vitrinas de producto en primer plano", "Fatta per vetrine di prodotto in primo piano", "Feita para vitrines de produto em close"],
    ["Made to show many designs at once", "适合同时展示多件设计", "Conçue pour montrer plusieurs créations à la fois", "Hecha para mostrar muchos diseños a la vez", "Fatta per mostrare molti design insieme", "Feita para mostrar vários designs de uma vez"],
    ["Pairs full views with close-ups", "整体图与特写搭配展示", "Associe vues d'ensemble et gros plans", "Combina vistas completas con primeros planos", "Abbina viste complete a primi piani", "Combina vistas completas com close-ups"],
    ["Shows your pieces in styled scenes", "在布置好的场景中展示你的单品", "Présente vos pièces dans des scènes mises en scène", "Muestra tus piezas en escenas ambientadas", "Mostra i tuoi pezzi in scene allestite", "Mostra suas peças em cenários estilizados"],

    /* 模板卡按钮 / 选中态 / 预览（2026-12-02 补） */
    ["Use Template", "使用模板", "Utiliser le modèle", "Usar la plantilla", "Usa il modello", "Usar o modelo"],
    ["Selected", "已选择", "Sélectionné", "Seleccionado", "Selezionato", "Selecionado"],
    ["✓ Selected", "✓ 已选择", "✓ Sélectionné", "✓ Seleccionado", "✓ Selezionato", "✓ Selecionado"],
    ["Preview", "预览", "Aperçu", "Vista previa", "Anteprima", "Visualização"],

    /* 视频用途（推荐下拉） */
    ["Product Showcase", "产品展示", "Vitrine produits", "Vitrina de productos", "Vetrina prodotti", "Vitrine de produtos"],
    ["Product Collection", "产品系列", "Collection de produits", "Colección de productos", "Collezione di prodotti", "Coleção de produtos"],
    ["Color Inspiration", "色彩灵感", "Inspiration couleurs", "Inspiración de colores", "Ispirazione colori", "Inspiração de cores"],
    ["New Launch", "新品发布", "Nouveautés", "Nuevo lanzamiento", "Nuova uscita", "Novidades"],
    ["Wedding Inspiration", "婚礼灵感", "Inspiration mariage", "Inspiración de boda", "Ispirazione matrimonio", "Inspiração de casamento"],
    ["Not sure — skip", "不确定 — 跳过", "Je ne sais pas — passer", "No estoy seguro — omitir", "Non sono sicuro — salta", "Não sei — pular"],

    /* ---- 步骤 2 · 照片 ---- */
    ["Add Your Product Photos", "添加你的产品照片", "Ajoutez vos photos de produits", "Añade las fotos de tus productos", "Aggiungi le foto dei tuoi prodotti", "Adicione as fotos dos seus produtos"],
    ["Add your photos.", "上传你的照片。", "Ajoutez vos photos.", "Añade tus fotos.", "Aggiungi le tue foto.", "Adicione suas fotos."],
    ["Add a photo first.", "请先添加照片。", "Ajoutez d'abord une photo.", "Añade primero una foto.", "Prima aggiungi una foto.", "Primeiro adicione uma foto."],
    ["Upload Photos", "上传照片", "Téléverser des photos", "Subir fotos", "Carica foto", "Enviar fotos"],
    ["Click to upload photos, or drag and drop them here", "点击上传照片，或将照片拖放到这里", "Cliquez pour téléverser des photos, ou glissez-déposez-les ici", "Haz clic para subir fotos o arrástralas aquí", "Clicca per caricare le foto oppure trascinale qui", "Clique para enviar fotos ou arraste e solte aqui"],
    ["JPG or PNG · Original, high-resolution photos recommended", "JPG 或 PNG · 建议使用原始高分辨率照片", "JPG ou PNG · Photos originales haute résolution recommandées", "JPG o PNG · Se recomiendan fotos originales de alta resolución", "JPG o PNG · Si consigliano foto originali ad alta risoluzione", "JPG ou PNG · Recomendamos fotos originais em alta resolução"],
    ["Upload a clear photo of your invitation suite. Keep all pieces fully visible and details in focus.", "上传清晰的请柬套装照片，确保所有单品完整可见、细节清晰。", "Téléversez une photo nette de votre suite d'invitations. Gardez tous les éléments bien visibles et les détails nets.", "Sube una foto clara de tu conjunto de invitaciones. Mantén todas las piezas visibles y los detalles enfocados.", "Carica una foto nitida del tuo set di inviti. Mantieni tutti gli elementi ben visibili e i dettagli a fuoco.", "Envie uma foto nítida do seu conjunto de convites. Mantenha todas as peças visíveis e os detalhes em foco."],
    ["Photos stay private and are removed automatically when you close this tab.", "照片仅私用，关闭此标签页后自动删除。", "Les photos restent privées et sont supprimées automatiquement à la fermeture de cet onglet.", "Las fotos se mantienen privadas y se eliminan automáticamente al cerrar esta pestaña.", "Le foto restano private e vengono rimosse automaticamente alla chiusura di questa scheda.", "As fotos permanecem privadas e são removidas automaticamente ao fechar esta aba."],
    ["Back to Photos", "返回照片", "Retour aux photos", "Volver a las fotos", "Torna alle foto", "Voltar para as fotos"],
    ["Please choose JPG or PNG images.", "请选择 JPG 或 PNG 图片。", "Veuillez choisir des images JPG ou PNG.", "Elige imágenes JPG o PNG.", "Scegli immagini JPG o PNG.", "Escolha imagens JPG ou PNG."],
    ["Please choose an image file (PNG or JPG).", "请选择图片文件（PNG 或 JPG）。", "Veuillez choisir un fichier image (PNG ou JPG).", "Elige un archivo de imagen (PNG o JPG).", "Scegli un file immagine (PNG o JPG).", "Escolha um arquivo de imagem (PNG ou JPG)."],
    ["Recognizing design names — the next step unlocks in a few seconds.", "正在识别设计名称 — 几秒后解锁下一步。", "Reconnaissance des noms de créations — l'étape suivante s'ouvre dans quelques secondes.", "Reconociendo los nombres de los diseños — el siguiente paso se habilita en unos segundos.", "Riconoscimento dei nomi dei design — il passaggio successivo si sblocca tra pochi secondi.", "Reconhecendo os nomes dos designs — a próxima etapa é liberada em alguns segundos."],
    ["Detail", "细节", "Détail", "Detalle", "Dettaglio", "Detalhe"],
    ["Full", "整体", "Vue d'ensemble", "Vista completa", "Intera", "Vista completa"],

    /* 选定模板后的上传提示（pick-note） */
    ["Add 1–8 photos of the same invitation design. Include a full view and close-ups of details you’d like to highlight.", "添加 1–8 张同一请柬设计的照片，包含整体图和想突出的细节特写。", "Ajoutez 1–8 photos d'une même création. Incluez une vue d'ensemble et des gros plans sur les détails à mettre en valeur.", "Añade 1–8 fotos del mismo diseño de invitación. Incluye una vista completa y primeros planos de los detalles que quieras destacar.", "Aggiungi 1–8 foto dello stesso design di invito. Includi una vista completa e primi piani dei dettagli da mettere in risalto.", "Adicione 1–8 fotos do mesmo design de convite. Inclua uma vista completa e close-ups dos detalhes que quer destacar."],
    ["Add 2–8 photos, one per design. Name each design under its photo.", "添加 2–8 张照片，每件设计一张，并在照片下方标注设计名称。", "Ajoutez 2–8 photos, une par création. Nommez chaque création sous sa photo.", "Añade 2–8 fotos, una por diseño. Nombra cada diseño debajo de su foto.", "Aggiungi 2–8 foto, una per design. Assegna un nome a ogni design sotto la foto.", "Adicione 2–8 fotos, uma por design. Nomeie cada design abaixo da foto."],
    ["Add 6 or more photos of your stationery. They scroll in two columns for a clean, text-free showcase.", "上传 6 张以上文具照片，双栏滚动展示，干净无字。", "Ajoutez au moins 6 photos de votre papeterie. Elles défilent sur deux colonnes pour une vitrine épurée, sans texte.", "Añade 6 o más fotos de tu papelería. Se desplazan en dos columnas para una vitrina limpia y sin texto.", "Aggiungi 6 o più foto della tua cancelleria. Scorrono su due colonne per una vetrina pulita e senza testo.", "Adicione 6 ou mais fotos da sua papelaria. Elas rolam em duas colunas para uma vitrine limpa e sem texto."],
    ["Add 4–8 photos of your stationery. The first four open as a grid, then each piece is shown one by one.", "添加 4–8 张文具照片：前四张组成宫格开场，随后逐一展示。", "Ajoutez 4–8 photos de votre papeterie. Les quatre premières s'ouvrent en grille, puis chaque pièce est présentée l'une après l'autre.", "Añade 4–8 fotos de tu papelería. Las primeras cuatro abren en cuadrícula y luego cada pieza se muestra una a una.", "Aggiungi 4–8 foto della tua cancelleria. Le prime quattro si aprono a griglia, poi ogni pezzo viene mostrato uno alla volta.", "Adicione 4–8 fotos da sua papelaria. As primeiras quatro abrem em grade e depois cada peça é mostrada uma a uma."],
    ["Add 5 or more photos. Each plays in quick, beat-synced cuts.", "上传 5 张以上照片，每张以卡点快剪呈现。", "Ajoutez au moins 5 photos. Chacune passe en coupes rapides synchronisées.", "Añade 5 o más fotos. Cada una pasa en cortes rápidos al ritmo.", "Aggiungi 5 o più foto. Ognuna passa in tagli rapidi a ritmo.", "Adicione 5 ou mais fotos. Cada uma passa em cortes rápidos no ritmo."],
    ["Add 6–12 photos. The film-style cut rotates and pans across your designs on the beat.", "添加 6–12 张照片，电影感剪辑按节拍旋转和平移展示你的设计。", "Ajoutez 6–12 photos. Le montage filmique fait pivoter et glisser vos créations sur le rythme.", "Añade 6–12 fotos. El corte cinematográfico rota y desplaza tus diseños al compás.", "Aggiungi 6–12 foto. Il montaggio cinematografico ruota e scorre sui tuoi design a tempo.", "Adicione 6–12 fotos. O corte cinematográfico gira e desliza pelos seus designs no ritmo."],
    ["Add 5 or more photos. An opening reveals three panels, then each photo is shown in turn.", "上传 5 张以上照片：开场呈现三联画面，随后逐张展示。", "Ajoutez au moins 5 photos. Une ouverture révèle trois panneaux, puis chaque photo est présentée à tour de rôle.", "Añade 5 o más fotos. Una apertura revela tres paneles y luego cada foto se muestra por turnos.", "Aggiungi 5 o più foto. Un'apertura rivela tre pannelli, poi ogni foto viene mostrata in sequenza.", "Adicione 5 ou mais fotos. Uma abertura revela três painéis e depois cada foto é mostrada em sequência."],
    ["Add 3 or more photos. A countdown opens with a title, then each photo is ranked with its name.", "上传 3 张以上照片：以标题开场倒计时，随后逐张按名次展示。", "Ajoutez au moins 3 photos. Un compte à rebours s'ouvre avec un titre, puis chaque photo est classée avec son nom.", "Añade 3 o más fotos. Una cuenta atrás abre con un título y luego cada foto se clasifica con su nombre.", "Aggiungi 3 o più foto. Un countdown si apre con un titolo, poi ogni foto è classificata con il suo nome.", "Adicione 3 ou mais fotos. Uma contagem regressiva abre com um título e depois cada foto é classificada com seu nome."],
    ["Add 2–8 photos, one per design. Each slides to the centre while the rest wait at the edges.", "添加 2–8 张照片，每件设计一张：当前设计滑向中央，其余在两侧等候。", "Ajoutez 2–8 photos, une par création. Chacune glisse au centre pendant que les autres attendent sur les bords.", "Añade 2–8 fotos, una por diseño. Cada una se desliza al centro mientras las demás esperan en los bordes.", "Aggiungi 2–8 foto, una per design. Ognuna scorre al centro mentre le altre attendono ai bordi.", "Adicione 2–8 fotos, uma por design. Cada uma desliza ao centro enquanto as demais esperam nas bordas."],
    ["Add 3–12 photos of your stationery. We pair them with colour swatches pulled from your photos, then reveal each piece.", "添加 3–12 张文具照片：我们会从照片提取色卡搭配展示，然后逐一呈现每件单品。", "Ajoutez 3–12 photos de votre papeterie. Nous les associons aux nuanciers tirés de vos photos, puis révélons chaque pièce.", "Añade 3–12 fotos de tu papelería. Las combinamos con muestras de color extraídas de tus fotos y luego revelamos cada pieza.", "Aggiungi 3–12 foto della tua cancelleria. Le abbiniamo ai campioni di colore estratti dalle foto, poi riveliamo ogni pezzo.", "Adicione 3–12 fotos da sua papelaria. As combinamos com amostras de cores extraídas das fotos e depois revelamos cada peça."],
    ["Add your photos and the template's camera work is applied automatically.", "上传照片后，模板运镜会自动套用。", "Ajoutez vos photos : les mouvements de caméra du modèle sont appliqués automatiquement.", "Añade tus fotos y los movimientos de cámara de la plantilla se aplican automáticamente.", "Aggiungi le tue foto e i movimenti di camera del modello vengono applicati automaticamente.", "Adicione suas fotos e os movimentos de câmera do modelo são aplicados automaticamente."],

    /* ---- 步骤 3 · 格式 ---- */
    ["Choose Format", "选择格式", "Choisir le format", "Elegir formato", "Scegli formato", "Escolher formato"],
    ["Choose Your Video Format", "选择视频格式", "Choisissez le format de votre vidéo", "Elige el formato de tu vídeo", "Scegli il formato del video", "Escolha o formato do seu vídeo"],
    ["Choose the format that best fits where you’ll share your video.", "选择最适合你分享视频渠道的格式。", "Choisissez le format le mieux adapté à l'endroit où vous partagerez votre vidéo.", "Elige el formato que mejor se adapte al lugar donde compartirás tu vídeo.", "Scegli il formato più adatto a dove condividerai il video.", "Escolha o formato que melhor se encaixa onde você compartilhará seu vídeo."],
    ["Choose vertical or square.", "选择竖版或方形。", "Choisissez vertical ou carré.", "Elige vertical o cuadrado.", "Scegli verticale o quadrato.", "Escolha vertical ou quadrado."],
    ["Vertical · 9:16", "竖版 · 9:16", "Vertical · 9:16", "Vertical · 9:16", "Verticale · 9:16", "Vertical · 9:16"],
    ["Square · 1:1", "方形 · 1:1", "Carré · 1:1", "Cuadrado · 1:1", "Quadrato · 1:1", "Quadrado · 1:1"],
    ["Recommended", "推荐", "Recommandé", "Recomendado", "Consigliato", "Recomendado"],
    ["Recommended for Reels, Stories, and TikTok.", "适合 Reels、快拍和 TikTok。", "Recommandé pour Reels, Stories et TikTok.", "Recomendado para Reels, Stories y TikTok.", "Consigliato per Reels, Stories e TikTok.", "Recomendado para Reels, Stories e TikTok."],
    ["Ideal for square feed posts and product showcases.", "适合方形信息流帖子和产品展示。", "Idéal pour les publications carrées et les vitrines produits.", "Ideal para publicaciones cuadradas y vitrinas de producto.", "Ideale per post quadrati nel feed e vetrine di prodotto.", "Ideal para publicações quadradas no feed e vitrines de produto."],
    ["All your photos are square, so Square · 1:1 is pre-selected — they keep their full 1:1 picture. Prefer vertical? Just pick 9:16.", "你的照片全部是方形，已预选方形 · 1:1 — 保留完整 1:1 画面。想要竖版？直接选 9:16。", "Toutes vos photos sont carrées, donc Carré · 1:1 est présélectionné — elles gardent leur image 1:1 complète. Vous préférez vertical ? Choisissez 9:16.", "Tus fotos son todas cuadradas, por eso está preseleccionado Cuadrado · 1:1 — conservan su imagen 1:1 completa. ¿Prefieres vertical? Elige 9:16.", "Le tue foto sono tutte quadrate, quindi è preselezionato Quadrato · 1:1 — mantengono l'immagine 1:1 completa. Preferisci verticale? Scegli 9:16.", "Suas fotos são todas quadradas, por isso Quadrado · 1:1 está pré-selecionado — elas mantêm a imagem 1:1 completa. Prefere vertical? Escolha 9:16."],
    ["We'll adapt your photos to the selected format. Check the preview to make sure important details stay visible.", "我们会把照片适配到所选格式，请查看预览确认重要细节完整可见。", "Nous adapterons vos photos au format choisi. Vérifiez l'aperçu pour vous assurer que les détails importants restent visibles.", "Adaptaremos tus fotos al formato seleccionado. Revisa la vista previa para asegurar que los detalles importantes sigan visibles.", "Adatteremo le tue foto al formato selezionato. Controlla l'anteprima per assicurarti che i dettagli importanti restino visibili.", "Adaptaremos suas fotos ao formato selecionado. Verifique a pré-visualização para garantir que os detalhes importantes continuem visíveis."],
    ["Next: Choose Format", "下一步：选择格式", "Suivant : Choisir le format", "Siguiente: Elegir formato", "Avanti: Scegli formato", "Próximo: Escolher formato"],
    ["Back to Templates", "返回模板", "Retour aux modèles", "Volver a las plantillas", "Torna ai modelli", "Voltar para os modelos"],

    /* ---- 步骤 4 · 定制 ---- */
    ["Customize Your Video", "定制你的视频", "Personnalisez votre vidéo", "Personaliza tu vídeo", "Personalizza il tuo video", "Personalize seu vídeo"],
    ["Add text, music, and your brand.", "添加文字、音乐和品牌元素。", "Ajoutez du texte, de la musique et votre marque.", "Añade texto, música y tu marca.", "Aggiungi testo, musica e il tuo marchio.", "Adicione texto, música e sua marca."],
    ["Add text, voiceover, music, and your logo. All optional.", "添加文字、配音、音乐和 logo，均可选。", "Ajoutez texte, voix off, musique et logo. Tout est optionnel.", "Añade texto, locución, música y tu logo. Todo opcional.", "Aggiungi testo, voce narrante, musica e logo. Tutto facoltativo.", "Adicione texto, locução, música e seu logo. Tudo opcional."],
    ["On-Screen Text", "画面文字", "Texte à l'écran", "Texto en pantalla", "Testo a schermo", "Texto na tela"],
    ["Add a short headline to your video.", "为视频添加一句简短标题。", "Ajoutez un court titre à votre vidéo.", "Añade un titular corto a tu vídeo.", "Aggiungi un breve titolo al tuo video.", "Adicione um título curto ao seu vídeo."],
    ["Text style", "文字样式", "Style de texte", "Estilo de texto", "Stile del testo", "Estilo de texto"],
    ["Light Italic · Cormorant", "细斜体 · Cormorant", "Italique fin · Cormorant", "Itálica ligera · Cormorant", "Corsivo leggero · Cormorant", "Itálico leve · Cormorant"],
    ["Serif · Cormorant", "衬线体 · Cormorant", "Serif · Cormorant", "Serif · Cormorant", "Serif · Cormorant", "Serifa · Cormorant"],
    ["Serif Italic · Cormorant (default)", "衬线斜体 · Cormorant（默认）", "Serif italique · Cormorant (par défaut)", "Serif cursiva · Cormorant (predeterminado)", "Serif corsivo · Cormorant (predefinito)", "Serifa itálico · Cormorant (padrão)"],
    ["Script · Great Vibes", "手写体 · Great Vibes", "Script · Great Vibes", "Escritura · Great Vibes", "Corsivo · Great Vibes", "Escrita · Great Vibes"],
    ["Title · serif", "标题 · 衬线体", "Titre · serif", "Título · serif", "Titolo · serif", "Título · serifa"],
    ["Subtitle · script", "副标题 · 手写体", "Sous-titre · script", "Subtítulo · escritura", "Sottotitolo · corsivo", "Legenda · escrita"],
    ["Colour swatches", "色卡", "Nuancier", "Muestras de color", "Campioni di colore", "Amostras de cores"],
    ["Read from your photos — pick shades that match your stationery.", "从你的照片中读取 — 选择与文具匹配的色系。", "Lu depuis vos photos — choisissez des teintes assorties à votre papeterie.", "Leído de tus fotos — elige tonos que combinen con tu papelería.", "Letto dalle tue foto — scegli le tonalità abbinate alla tua cancelleria.", "Lido das suas fotos — escolha tons que combinem com sua papelaria."],
    ["Four dots sit on the corner of your hero card — tap to fine-tune any shade.", "主图卡片四角有圆点 — 点击可微调任一颜色。", "Quatre points se trouvent sur les coins de votre carte principale — touchez pour ajuster chaque teinte.", "Cuatro puntos en las esquinas de tu tarjeta principal — toca para ajustar cualquier tono.", "Quattro punti agli angoli della card principale — tocca per regolare ogni tonalità.", "Quatro pontos ficam nos cantos do seu card principal — toque para ajustar qualquer tom."],
    ["Swatches are detected from your photos — fine-tune any shade before rendering. Only colours actually present are shown.", "色卡从照片中识别 — 渲染前可微调任一颜色。仅显示实际出现的颜色。", "Le nuancier est détecté depuis vos photos — ajustez chaque teinte avant le rendu. Seules les couleurs réellement présentes sont affichées.", "Las muestras se detectan de tus fotos — ajusta cualquier tono antes de renderizar. Solo se muestran los colores realmente presentes.", "I campioni sono rilevati dalle tue foto — regola ogni tonalità prima del rendering. Vengono mostrati solo i colori realmente presenti.", "As amostras são detectadas das suas fotos — ajuste qualquer tom antes de renderizar. Apenas as cores realmente presentes são exibidas."],
    ["Swatches re-read from your photos — fine-tune any shade before rendering.", "色卡已从照片重新识别 — 渲染前可微调任一颜色。", "Nuancier relu depuis vos photos — ajustez chaque teinte avant le rendu.", "Muestras releídas de tus fotos — ajusta cualquier tono antes de renderizar.", "Campioni riletti dalle tue foto — regola ogni tonalità prima del rendering.", "Amostras relidas das suas fotos — ajuste qualquer tom antes de renderizar."],
    ["Detect colours again", "重新识别颜色", "Redétecter les couleurs", "Detectar colores de nuevo", "Rileva di nuovo i colori", "Detectar cores novamente"],
    ["We read the palette name from your photos. Type your own wording if it doesn’t match.", "色名从照片识别，如不合适可直接输入自己的文案。", "Le nom de la palette est lu depuis vos photos. Saisissez votre propre formulation s'il ne correspond pas.", "Leemos el nombre de la paleta de tus fotos. Escribe tu propio texto si no encaja.", "Il nome della palette è letto dalle tue foto. Scrivi la tua formulazione se non corrisponde.", "Lemos o nome da paleta das suas fotos. Digite seu próprio texto se não combinar."],
    ["Apply", "应用", "Appliquer", "Aplicar", "Applica", "Aplicar"],
    ["Voiceover", "配音", "Voix off", "Locución", "Voce narrante", "Locução"],
    ["Add an AI-generated voice to introduce your design.", "添加 AI 配音来介绍你的设计。", "Ajoutez une voix générée par IA pour présenter votre création.", "Añade una voz generada por IA para presentar tu diseño.", "Aggiungi una voce generata dall'IA per presentare il tuo design.", "Adicione uma voz gerada por IA para apresentar seu design."],
    ["Key product detail", "产品关键信息", "Détail clé du produit", "Detalle clave del producto", "Dettaglio chiave del prodotto", "Detalhe chave do produto"],
    ["Call to action", "行动号召", "Appel à l'action", "Llamada a la acción", "Invito all'azione", "Chamada para ação"],
    ["See the full collection", "查看完整系列", "Voir toute la collection", "Ver la colección completa", "Vedi la collezione completa", "Ver a coleção completa"],
    ["Ask about custom orders", "咨询定制订单", "Demander des commandes personnalisées", "Consultar pedidos personalizados", "Chiedi informazioni sugli ordini personalizzati", "Perguntar sobre pedidos personalizados"],
    ["Request samples", "索取样品", "Demander des échantillons", "Solicitar muestras", "Richiedi campioni", "Solicitar amostras"],
    ["A short English narration is written to match your video’s timing and burned in as subtitles. Adds about a minute.", "根据视频时长自动撰写一段英文旁白，并以字幕形式烧录进视频。大约额外增加一分钟。", "Une narration en anglais est rédigée pour correspondre au rythme de votre vidéo, puis incrustée en sous-titres. Ajoute environ une minute.", "Se redacta una narración en inglés acorde a la duración de tu vídeo y se incorpora como subtítulos. Añade alrededor de un minuto.", "Una narrazione in inglese viene scritta in base ai tempi del tuo video e inserita come sottotitoli. Aggiunge circa un minuto.", "Uma narração em inglês é escrita para combinar com a duração do seu vídeo e gravada como legendas. Adiciona cerca de um minuto."],
    ["Background Music", "背景音乐", "Musique de fond", "Música de fondo", "Musica di sottofondo", "Música de fundo"],
    ["Use the template music, upload your own, or create a video without music.", "使用模板音乐、上传自己的音乐，或生成无音乐视频。", "Utilisez la musique du modèle, la vôtre, ou créez une vidéo sans musique.", "Usa la música de la plantilla, sube la tuya o crea un vídeo sin música.", "Usa la musica del modello, carica la tua o crea un video senza musica.", "Use a música do modelo, envie a sua ou crie um vídeo sem música."],
    ["Use Template Music", "使用模板音乐", "Utiliser la musique du modèle", "Usar la música de la plantilla", "Usa la musica del modello", "Usar a música do modelo"],
    ["Upload My Own Music", "上传我自己的音乐", "Téléverser ma propre musique", "Subir mi propia música", "Carica la mia musica", "Enviar minha própria música"],
    ["No Music", "不用音乐", "Sans musique", "Sin música", "Senza musica", "Sem música"],
    ["Upload Music", "上传音乐", "Téléverser de la musique", "Subir música", "Carica musica", "Enviar música"],
    ["Music", "音乐", "Musique", "Música", "Musica", "Música"],
    ["Logo & End Card", "Logo 与结尾卡", "Logo & carte de fin", "Logo y tarjeta final", "Logo e card finale", "Logo e card final"],
    ["Add your logo and a closing tagline at the end of the video.", "在视频结尾添加你的 logo 和结束标语。", "Ajoutez votre logo et un slogan de clôture à la fin de la vidéo.", "Añade tu logo y un eslogan final al terminar el vídeo.", "Aggiungi il tuo logo e uno slogan finale alla fine del video.", "Adicione seu logo e uma frase final no fim do vídeo."],
    ["Logo · PNG (transparent) or JPG — both supported", "Logo · PNG（透明）或 JPG — 均可", "Logo · PNG (transparent) ou JPG — les deux sont acceptés", "Logo · PNG (transparente) o JPG — ambos admitidos", "Logo · PNG (trasparente) o JPG — entrambi supportati", "Logo · PNG (transparente) ou JPG — ambos aceitos"],
    ["Upload logo", "上传 logo", "Téléverser un logo", "Subir logo", "Carica logo", "Enviar logo"],
    ["No logo selected", "未选择 logo", "Aucun logo sélectionné", "Ningún logo seleccionado", "Nessun logo selezionato", "Nenhum logo selecionado"],
    ["Tagline (optional)", "标语（可选）", "Slogan (optionnel)", "Eslogan (opcional)", "Slogan (facoltativo)", "Frase final (opcional)"],
    ["Enable branding outro", "启用结尾品牌画面", "Activer l'outro de marque", "Activar cierre de marca", "Attiva outro di marca", "Ativar encerramento de marca"],

    /* 各模板专属字段说明 */
    ["Collection title · shown on the opening board", "合集标题 · 显示在开画面板上", "Titre de la collection · affiché sur le tableau d'ouverture", "Título de la colección · mostrado en el panel de apertura", "Titolo della collezione · mostrato sulla scheda di apertura", "Título da coleção · exibido no quadro de abertura"],
    ["Collection title · dark serif on white bars, shown at the opening — leave blank for the default (use · to split two lines)", "合集标题 · 开场白底深色衬线字 — 留空用默认（用 · 分隔两行）", "Titre de la collection · serif foncé sur bandeaux blancs, à l'ouverture — laissez vide pour la valeur par défaut (utilisez · pour deux lignes)", "Título de la colección · serif oscuro sobre barras blancas, en la apertura — déjalo vacío para el valor predeterminado (usa · para dos líneas)", "Titolo della collezione · serif scuro su barre bianche, all'apertura — lascia vuoto per il predefinito (usa · per due righe)", "Título da coleção · serifa escura em barras brancas, na abertura — deixe em branco para o padrão (use · para duas linhas)"],
    ["First title · shown on the mock-up photo — leave blank for the default", "首个标题 · 显示在样机照片上 — 留空用默认", "Premier titre · affiché sur la photo maquette — laissez vide pour la valeur par défaut", "Primer título · mostrado en la foto de muestra — déjalo vacío para el valor predeterminado", "Primo titolo · mostrato sulla foto mock-up — lascia vuoto per il predefinito", "Primeiro título · exibido na foto de maquete — deixe em branco para o padrão"],
    ["Label · shown on every following photo — leave blank for the default", "标签 · 显示在后续每张照片上 — 留空用默认", "Étiquette · affichée sur chaque photo suivante — laissez vide pour la valeur par défaut", "Etiqueta · mostrada en cada foto siguiente — déjala vacía para el valor predeterminado", "Etichetta · mostrata su ogni foto successiva — lascia vuoto per il predefinito", "Etiqueta · exibida em cada foto seguinte — deixe em branco para o padrão"],
    ["Headline · bold top line (e.g. NEW COLLECTION)", "主标题 · 顶部粗体行（如 NEW COLLECTION）", "Titre · ligne supérieure en gras (ex. NOUVELLE COLLECTION)", "Titular · línea superior en negrita (p. ej. NEW COLLECTION)", "Titolo · riga superiore in grassetto (es. NEW COLLECTION)", "Título · linha superior em negrito (ex. NEW COLLECTION)"],
    ["Subtitle · light line under the headline (e.g. Our Wedding Invitations)", "副标题 · 主标题下的细行（如 Our Wedding Invitations）", "Sous-titre · ligne fine sous le titre (ex. Nos faire-parts de mariage)", "Subtítulo · línea fina bajo el titular (p. ej. Our Wedding Invitations)", "Sottotitolo · riga sottile sotto il titolo (es. Our Wedding Invitations)", "Legenda · linha fina sob o título (ex. Our Wedding Invitations)"],
    ["Opening title · headline of the first scene (blank = TOP + photo count)", "开场标题 · 第一个场景的大标题（留空 = TOP + 照片数）", "Titre d'ouverture · titre de la première scène (vide = TOP + nombre de photos)", "Título de apertura · titular de la primera escena (vacío = TOP + número de fotos)", "Titolo di apertura · titolo della prima scena (vuoto = TOP + numero di foto)", "Título de abertura · título da primeira cena (em branco = TOP + número de fotos)"],
    ["Opening subtitle · optional small line under the title", "开场副标题 · 标题下的可选小字", "Sous-titre d'ouverture · petite ligne optionnelle sous le titre", "Subtítulo de apertura · pequeña línea opcional bajo el título", "Sottotitolo di apertura · piccola riga facoltativa sotto il titolo", "Legenda de abertura · pequena linha opcional sob o título"],
    ["Opening title · italic serif, shown for 1 second — leave blank for the default", "开场标题 · 斜体衬线显示 1 秒 — 留空用默认", "Titre d'ouverture · serif italique, affiché 1 seconde — laissez vide pour la valeur par défaut", "Título de apertura · serif en cursiva, mostrado 1 segundo — déjalo vacío para el valor predeterminado", "Titolo di apertura · serif corsivo, mostrato per 1 secondo — lascia vuoto per il predefinito", "Título de abertura · serifa em itálico, exibido por 1 segundo — deixe em branco para o padrão"],
    ["On-screen caption · italic, shown throughout — leave blank for the default", "画面字幕 · 斜体全程显示 — 留空用默认", "Légende à l'écran · italique, affichée en continu — laissez vide pour la valeur par défaut", "Leyenda en pantalla · cursiva, mostrada durante todo el vídeo — déjala vacía para el valor predeterminado", "Didascalia a schermo · corsivo, mostrata per tutta la durata — lascia vuoto per il predefinito", "Legenda na tela · itálico, exibida durante todo o vídeo — deixe em branco para o padrão"],
    ["On-screen subtitle · shown in the upper part of the video — leave blank and we’ll write one from your photos", "画面副标题 · 显示在视频上方 — 留空则根据照片自动生成", "Sous-titre à l'écran · affiché en haut de la vidéo — laissez vide et nous le rédigerons d'après vos photos", "Subtítulo en pantalla · mostrado en la parte superior del vídeo — déjalo vacío y lo redactaremos a partir de tus fotos", "Sottotitolo a schermo · mostrato nella parte superiore del video — lascia vuoto e lo scriveremo dalle tue foto", "Legenda na tela · exibida na parte superior do vídeo — deixe em branco e escreveremos uma a partir das suas fotos"],
    ["On-screen text · shown in the upper part of the video — leave blank and we’ll write one from your photos", "画面文字 · 显示在视频上方 — 留空则根据照片自动生成", "Texte à l'écran · affiché en haut de la vidéo — laissez vide et nous le rédigerons d'après vos photos", "Texto en pantalla · mostrado en la parte superior del vídeo — déjalo vacío y lo redactaremos a partir de tus fotos", "Testo a schermo · mostrato nella parte superiore del video — lascia vuoto e lo scriveremo dalle tue foto", "Texto na tela · exibido na parte superior do vídeo — deixe em branco e escreveremos um a partir das suas fotos"],
    ["Subtitle · colour name — detected from your photos, edit if needed", "副标题 · 色名 — 从照片识别，可修改", "Sous-titre · nom de la couleur — détecté de vos photos, modifiable", "Subtítulo · nombre del color — detectado de tus fotos, editable si hace falta", "Sottotitolo · nome del colore — rilevato dalle foto, modificabile se serve", "Legenda · nome da cor — detectado das suas fotos, edite se necessário"],
    ["Video headline", "视频标题", "Titre de la vidéo", "Titular del vídeo", "Titolo del video", "Título do vídeo"],
    ["Footer text · your website or tagline", "页脚文字 · 你的网站或标语", "Texte de pied · votre site ou slogan", "Texto del pie · tu web o eslogan", "Testo a piè · sito o slogan", "Texto do rodapé · seu site ou slogan"],
    ["Video Summary", "视频摘要", "Résumé vidéo", "Resumen del vídeo", "Riepilogo video", "Resumo do vídeo"],
    ["Video purpose", "视频用途", "Objectif de la vidéo", "Propósito del vídeo", "Scopo del video", "Objetivo do vídeo"],

    /* ---- 步骤 5 · 生成 ---- */
    ["Creating Your Video", "正在生成你的视频", "Création de votre vidéo", "Creando tu vídeo", "Creazione del tuo video", "Criando seu vídeo"],
    ["Your video is being created. Please keep this tab open until it’s ready.", "视频正在生成，完成前请勿关闭此标签页。", "Votre vidéo est en cours de création. Gardez cet onglet ouvert jusqu'à ce qu'elle soit prête.", "Tu vídeo se está creando. Mantén esta pestaña abierta hasta que esté listo.", "Il tuo video è in creazione. Tieni aperta questa scheda finché non è pronto.", "Seu vídeo está sendo criado. Mantenha esta aba aberta até ficar pronto."],
    ["Starting…", "正在启动…", "Démarrage…", "Empezando…", "Avvio…", "Iniciando…"],
    ["Your video is ready", "你的视频已生成", "Votre vidéo est prête", "Tu vídeo está listo", "Il tuo video è pronto", "Seu vídeo está pronto"],
    ["Preview your video, then download it to share.", "预览你的视频，然后下载分享。", "Prévisualisez votre vidéo, puis téléchargez-la pour la partager.", "Previsualiza tu vídeo y descárgalo para compartir.", "Anteprima del video, poi scaricalo per condividerlo.", "Visualize seu vídeo e baixe para compartilhar."],
    ["Download video", "下载视频", "Télécharger la vidéo", "Descargar vídeo", "Scarica il video", "Baixar vídeo"],
    ["open the video in a new tab", "在新标签页打开视频", "ouvrir la vidéo dans un nouvel onglet", "abrir el vídeo en una pestaña nueva", "apri il video in una nuova scheda", "abrir o vídeo em uma nova aba"],
    ["Make another video", "再做一个视频", "Créer une autre vidéo", "Hacer otro vídeo", "Fai un altro video", "Fazer outro vídeo"],
    ["Create, preview, and download your video.", "生成、预览并下载你的视频。", "Créez, prévisualisez et téléchargez votre vidéo.", "Crea, previsualiza y descarga tu vídeo.", "Crea, visualizza in anteprima e scarica il tuo video.", "Crie, visualize e baixe seu vídeo."],
    ["Create & Download", "生成并下载", "Créer et télécharger", "Crear y descargar", "Crea e scarica", "Criar e baixar"],
    ["Create Video", "生成视频", "Créer la vidéo", "Crear vídeo", "Crea video", "Criar vídeo"],

    /* ---- toast / 动态提示 ---- */
    ["Saved.", "已保存。", "Enregistré.", "Guardado.", "Salvato.", "Salvo."],
    ["Audio too large — please keep it under 30MB.", "音频过大 — 请保持在 30MB 以内。", "Audio trop volumineux — moins de 30 Mo requis.", "Audio demasiado grande — mantenlo por debajo de 30 MB.", "Audio troppo grande — tienilo sotto i 30 MB.", "Áudio muito grande — mantenha abaixo de 30 MB."],
    ["Logo too large — please keep it under 8MB.", "Logo 过大 — 请保持在 8MB 以内。", "Logo trop volumineux — moins de 8 Mo requis.", "Logo demasiado grande — mantenlo por debajo de 8 MB.", "Logo troppo grande — tienilo sotto gli 8 MB.", "Logo muito grande — mantenha abaixo de 8 MB."],
    ["Logo added — it will appear on a closing board at the end of your video.", "Logo 已添加 — 将出现在视频结尾的收尾画面。", "Logo ajouté — il apparaîtra sur une carte de clôture à la fin de votre vidéo.", "Logo añadido — aparecerá en una tarjeta final al terminar tu vídeo.", "Logo aggiunto — apparirà su una card finale alla fine del video.", "Logo adicionado — aparecerá em um card final no fim do seu vídeo."],
    ["Uploading your logo…", "正在上传 logo…", "Téléversement du logo…", "Subiendo tu logo…", "Caricamento del logo…", "Enviando seu logo…"],
    ["Please wait — your logo is still uploading.", "请稍候 — logo 还在上传中。", "Veuillez patienter — le logo est en cours de téléversement.", "Espera — tu logo sigue subiéndose.", "Attendi — il logo è ancora in caricamento.", "Aguarde — seu logo ainda está sendo enviado."],
    ["Your music is not uploaded yet — finish the upload in step 4, or pick “Use Template Music” / “No Music”.", "你的音乐尚未上传完成 — 请在第 4 步完成上传，或选择“使用模板音乐”/“不用音乐”。", "Votre musique n'est pas encore téléversée — terminez le téléversement à l'étape 4, ou choisissez « Musique du modèle » / « Sans musique ».", "Tu música aún no se ha subido — termina de subirla en el paso 4 o elige “Usar la música de la plantilla” / “Sin música”.", "La tua musica non è ancora caricata — completa il caricamento al passaggio 4, oppure scegli “Usa la musica del modello” / “Senza musica”.", "Sua música ainda não foi enviada — conclua o envio na etapa 4 ou escolha “Usar a música do modelo” / “Sem música”."],
    ["Pick a music file in the dialog (or press “Upload Music”). Generation is blocked until a track is actually uploaded.", "请在对话框中选择音乐文件（或点击“上传音乐”）。未实际上传音轨前无法生成。", "Choisissez un fichier musical dans la boîte de dialogue (ou appuyez sur « Téléverser de la musique »). La génération est bloquée tant qu'une piste n'est pas réellement téléversée.", "Elige un archivo de música en el cuadro de diálogo (o pulsa “Subir música”). La generación está bloqueada hasta que se suba una pista.", "Scegli un file musicale nella finestra (o premi “Carica musica”). La generazione è bloccata finché una traccia non è realmente caricata.", "Escolha um arquivo de música na janela (ou pressione “Enviar música”). A geração fica bloqueada até que uma faixa seja realmente enviada."],
    ["Please fill in the required text:", "请先填写必填文字：", "Veuillez remplir les textes obligatoires :", "Rellena los textos obligatorios:", "Compila i testi obbligatori:", "Preencha os textos obrigatórios:"],
    ["、", "、", ", ", ", ", ", ", ", "],

    /* ---- 杂项 ---- */
    ["Creative · Paper Studio", "创意 · 纸品工作室", "Créatif · Studio Papier", "Creativo · Estudio de Papel", "Creativo · Paper Studio", "Criativo · Paper Studio"],
    ["Fit", "适配", "Ajuster", "Ajustar", "Adatta", "Ajustar"],
    ["Save", "保存", "Enregistrer", "Guardar", "Salva", "Salvar"],
    ["Cancel", "取消", "Annuler", "Cancelar", "Annulla", "Cancelar"],
    ["Next", "下一步", "Suivant", "Siguiente", "Avanti", "Próximo"],
    ["Studio setup", "工作室设置", "Réglages du studio", "Ajustes del estudio", "Impostazioni studio", "Configurações do estúdio"],
    ["ARK API key", "ARK API 密钥", "Clé API Ark", "Clave API de Ark", "Chiave API Ark", "Chave de API Ark"],
    ["Endpoint", "接口地址", "Point de terminaison", "Endpoint", "Endpoint", "Endpoint"],
    ["Test connection", "测试连接", "Tester la connexion", "Probar conexión", "Testa connessione", "Testar conexão"],
    ["The photo read and any AI features use this Volcengine Ark key. Leave it blank to run on local compute only.", "照片识别与 AI 功能使用此火山方舟密钥。留空则仅使用本地算力。", "La lecture des photos et les fonctions IA utilisent cette clé Volcengine Ark. Laissez vide pour n'utiliser que le calcul local.", "La lectura de fotos y las funciones de IA usan esta clave de Volcengine Ark. Déjala vacía para usar solo cómputo local.", "La lettura delle foto e le funzioni IA usano questa chiave Volcengine Ark. Lascia vuoto per usare solo calcolo locale.", "A leitura de fotos e os recursos de IA usam esta chave Volcengine Ark. Deixe em branco para usar apenas computação local."],
    ["Captions", "字幕", "Sous-titres", "Subtítulos", "Sottotitoli", "Legendas"],
    ["Logo (branding)", "Logo（品牌）", "Logo (marque)", "Logo (marca)", "Logo (brand)", "Logo (marca)"],
    ["Voiceover unavailable", "配音不可用", "Voix off indisponible", "Locución no disponible", "Voce narrante non disponibile", "Locução indisponível"],

    /* ---- 分类（templates.json categories） ---- */
    ["All", "全部", "Tous", "Todas", "Tutti", "Todas"],
    ["Color Palettes", "色彩搭配", "Palettes de couleurs", "Paletas de colores", "Palette di colori", "Paletas de cores"],
    ["New & Featured", "新品与精选", "Nouveautés & sélection", "Novedades y destacados", "Novità e in evidenza", "Novidades e destaques"],

    /* ---- 模板名与描述（templates.json，按英文名为键） ---- */
    ["Grid Showcase", "宫格展示", "Vitrine en grille", "Vitrina en cuadrícula", "Vetrina a griglia", "Vitrine em grade"],
    ["Show matching invitations, menus, and cards in one coordinated video.", "在一条协调一致的视频里展示相互搭配的请柬、菜单与贺卡。", "Présentez invitations, menus et cartes assortis dans une vidéo coordonnée.", "Muestra invitaciones, menús y tarjetas combinadas en un vídeo coordinado.", "Mostra inviti, menu e biglietti abbinati in un video coordinato.", "Mostre convites, menus e cartões combinados em um vídeo coordenado."],
    ["Color Palette Showcase", "色彩展示", "Vitrine aux couleurs", "Vitrina de paleta de colores", "Vetrina palette di colori", "Vitrine de paleta de cores"],
    ["Present your stationery alongside matching colors and wedding details.", "让你的文具与匹配的色彩、婚礼细节同框呈现。", "Présentez votre papeterie avec les couleurs assorties et les détails du mariage.", "Presenta tu papelería junto a colores combinados y detalles de boda.", "Presenta la tua cancelleria con colori abbinati e dettagli del matrimonio.", "Apresente sua papelaria junto a cores combinadas e detalhes de casamento."],
    ["Wedding Moodboard", "婚礼情绪板", "Moodboard de mariage", "Moodboard de boda", "Moodboard di matrimonio", "Moodboard de casamento"],
    ["Bring your wedding photos and color palette together in one cohesive moodboard. Every uploaded photo gets its own full-screen moment.", "把婚礼照片与色彩搭配汇成一块完整的情绪板，每张上传照片都有独立的全屏展示时刻。", "Réunissez vos photos de mariage et votre palette dans un moodboard cohérent. Chaque photo téléversée obtient son propre moment plein écran.", "Reúne tus fotos de boda y tu paleta de colores en un moodboard cohesivo. Cada foto subida tiene su propio momento a pantalla completa.", "Unisci foto di matrimonio e palette di colori in un moodboard coerente. Ogni foto caricata ha il suo momento a schermo intero.", "Reúna fotos de casamento e paleta de cores em um moodboard coeso. Cada foto enviada tem seu próprio momento em tela cheia."],
    ["Wedding Signage & Decor", "婚礼标识与布置", "Signalétique & déco de mariage", "Señalética y decoración de boda", "Insegne e decorazioni di matrimonio", "Placas e decoração de casamento"],
    ["Showcase welcome signs, seating charts, and coordinated wedding decor.", "展示迎宾牌、座位表和成套的婚礼布置。", "Présentez panneaux d'accueil, plans de table et déco de mariage coordonnée.", "Muestra letreros de bienvenida, mapas de asientos y decoración de boda coordinada.", "Mostra insegne di benvenuto, tabelloni dei posti e decorazioni abbinate.", "Mostre placas de boas-vindas, mapas de assentos e decoração de casamento coordenada."],
    ["Collection Showcase", "系列展示", "Vitrine de collection", "Vitrina de colección", "Vetrina collezione", "Vitrine de coleção"],
    ["Introduce multiple designs, with a moment for each one.", "介绍多件设计，每一件都有专属瞬间。", "Présentez plusieurs créations, avec un moment pour chacune.", "Presenta varios diseños, con un momento para cada uno.", "Presenta più design, con un momento per ciascuno.", "Apresente vários designs, com um momento para cada um."],
    ["Before & After", "前后对比", "Avant & Après", "Antes y Después", "Prima & Dopo", "Antes e Depois"],
    ["Show the before, then reveal what changed with a bold transition. Perfect for designs, details, and transformations.", "先展示原图，再用大胆的转场揭示变化。适合设计、细节与改造对比。", "Montrez l'avant, puis révélez le changement avec une transition marquante. Parfait pour créations, détails et transformations.", "Muestra el antes y revela qué cambió con una transición llamativa. Perfecto para diseños, detalles y transformaciones.", "Mostra il prima, poi rivela cosa è cambiato con una transizione decisa. Perfetto per design, dettagli e trasformazioni.", "Mostre o antes e revele o que mudou com uma transição marcante. Perfeito para designs, detalhes e transformações."],
    ["New Arrivals Carousel", "新品轮播", "Carrousel des nouveautés", "Carrusel de novedades", "Carosello novità", "Carrossel de novidades"],
    ["Put each new design in the spotlight, with your collection title and website.", "让每件新品成为焦点，并带上你的合集标题与网站。", "Mettez chaque nouvelle création en avant, avec titre de collection et site web.", "Pon cada nuevo diseño en el centro, con tu título de colección y web.", "Metti in risalto ogni nuova creazione, con titolo della collezione e sito web.", "Coloque cada novo design em destaque, com título da coleção e site."],
    ["Wedding Color Inspiration", "婚礼色彩灵感", "Inspiration couleurs mariage", "Inspiración de colores de boda", "Ispirazione colori matrimonio", "Inspiração de cores de casamento"],
    ["Pair your stationery with wedding scenes to share a coordinated look.", "让文具与婚礼场景搭配，呈现协调的整体效果。", "Associez votre papeterie à des scènes de mariage pour un rendu coordonné.", "Combina tu papelería con escenas de boda para un look coordinado.", "Abbina la cancelleria a scene di matrimonio per un look coordinato.", "Combine sua papelaria com cenas de casamento para um visual coordenado."],
    ["Beat-Synced Showcase", "卡点展示", "Vitrine synchronisée", "Vitrina al ritmo", "Vetrina a ritmo", "Vitrine no ritmo"],
    ["Showcase your designs with quick cuts timed to the music.", "用卡着音乐节拍的快速剪辑展示你的设计。", "Présentez vos créations avec des coupes rapides calées sur la musique.", "Muestra tus diseños con cortes rápidos al ritmo de la música.", "Mostra i tuoi design con tagli rapidi sincronizzati con la musica.", "Mostre seus designs com cortes rápidos no ritmo da música."],
    ["Cinematic Showcase", "电影感展示", "Vitrine cinématique", "Vitrina cinematográfica", "Vetrina cinematografica", "Vitrine cinematográfica"],
    ["Highlight textures and details with slow, elegant motion.", "用缓慢优雅的运镜突出质感与细节。", "Mettez en valeur textures et détails avec des mouvements lents et élégants.", "Realza texturas y detalles con movimientos lentos y elegantes.", "Metti in risalto texture e dettagli con movimenti lenti ed eleganti.", "Destaque texturas e detalhes com movimentos lentos e elegantes."],
    ["Three-Panel Showcase", "三联展示", "Vitrine à trois volets", "Vitrina de tres paneles", "Vetrina a tre pannelli", "Vitrine em três painéis"],
    ["Open with a three-panel layout, then showcase each photo in turn.", "以三联画面开场，再逐张展示照片。", "Ouvrez sur une composition à trois volets, puis présentez chaque photo tour à tour.", "Abre con una composición de tres paneles y presenta cada foto por turnos.", "Apri con un layout a tre pannelli, poi mostra ogni foto in sequenza.", "Abra com um layout de três painéis e mostre cada foto em sequência."],
    ["Top Picks Countdown", "精选倒计时", "Compte à rebours des favoris", "Cuenta atrás de favoritos", "Countdown dei preferiti", "Contagem regressiva dos favoritos"],
    ["Count down your favorite designs with their names.", "带名字倒计时展示你的最爱设计。", "Comptez à rebours vos créations préférées avec leurs noms.", "Cuenta atrás tus diseños favoritos con sus nombres.", "Countdown dei tuoi design preferiti con i loro nomi.", "Contagem regressiva dos seus designs favoritos com seus nomes."],
    ["Product Spotlight", "单品聚焦", "Spotlight produit", "Produto protagonista", "Spotlight sul prodotto", "Destaque do produto"],
    ["Highlight one invitation design with gentle motion and detail close-ups.", "用轻柔运镜与细节特写聚焦一件请柬设计。", "Mettez en valeur une création avec des mouvements doux et des gros plans sur les détails.", "Destaca un diseño de invitación con movimientos suaves y primeros planos de detalles.", "Metti in risalto un design di invito con movimenti delicati e primi piani sui dettagli.", "Destaque um design de convite com movimentos suaves e close-ups de detalhes."],
    ["Dynamic Collection Showcase", "动感系列展示", "Vitrine de collection dynamique", "Vitrina dinámica de colección", "Vetrina collezione dinamica", "Vitrine dinâmica de coleção"],
    ["Showcase multiple invitation designs with dynamic transitions, rhythmic cuts, and a bold collection title.", "用动感转场、节奏剪辑和醒目的合集标题展示多件请柬设计。", "Présentez plusieurs créations avec transitions dynamiques, coupes rythmées et un titre de collection percutant.", "Muestra varios diseños de invitación con transiciones dinámicas, cortes rítmicos y un título de colección llamativo.", "Mostra più design di inviti con transizioni dinamiche, tagli ritmici e un titolo di collezione deciso.", "Mostre vários designs de convites com transições dinâmicas, cortes rítmicos e um título de coleção marcante."],
    ["B&W → Color Reveal", "黑白→彩色呈现", "N&B → Révélation couleur", "B/N → Revelación a color", "B/N → Rivelazione a colori", "P&B → Revelação em cores"],
    ["Each photo opens in black & white, then reveals in full colour with a continuous camera move. Add an optional opening title.", "每张照片先以黑白出现，再经连续运镜呈现全彩。可添加开场标题。", "Chaque photo s'ouvre en noir & blanc, puis se révèle en couleurs dans un mouvement de caméra continu. Titre d'ouverture optionnel.", "Cada foto abre en blanco y negro y se revela a todo color con un movimiento de cámara continuo. Añade un título de apertura opcional.", "Ogni foto si apre in bianco e nero, poi si rivela a colori con un movimento di camera continuo. Titolo di apertura facoltativo.", "Cada foto abre em preto e branco e se revela em cores com um movimento contínuo de câmera. Adicione um título de abertura opcional."],

    /* 单数/复数小词 */
    ["photo", "张照片", "photo", "foto", "foto", "foto"],
    ["photos", "张照片", "photos", "fotos", "foto", "fotos"],

    /* ---- 账户页 account.html（2026-12-01 全站同步） ---- */
    ["My Account - Product Video Studio", "我的账户 - 产品视频工作台", "Mon compte - Product Video Studio", "Mi cuenta - Product Video Studio", "Il mio account - Product Video Studio", "Minha conta - Product Video Studio"],
    ["My Account", "我的账户", "Mon compte", "Mi cuenta", "Il mio account", "Minha conta"],
    ["MY ACCOUNT", "我的账户", "MON COMPTE", "MI CUENTA", "IL MIO ACCOUNT", "MINHA CONTA"],
    ["SIGN IN", "登录", "CONNEXION", "INICIAR SESIÓN", "ACCEDI", "ENTRAR"],
    ["SIGN OUT", "退出登录", "DÉCONNEXION", "CERRAR SESIÓN", "ESCI", "SAIR"],
    ["Available Credits", "可用积分", "Crédits disponibles", "Créditos disponibles", "Crediti disponibili", "Créditos disponíveis"],
    ["Credits Used", "已用积分", "Crédits utilisés", "Créditos usados", "Crediti utilizzati", "Créditos usados"],
    ["Total Credits", "总积分", "Crédits totaux", "Créditos totales", "Crediti totali", "Créditos totais"],
    ["Generation History", "生成历史", "Historique des générations", "Historial de generaciones", "Cronologia generazioni", "Histórico de gerações"],
    ["Generated", "生成时间", "Généré le", "Generado", "Generato il", "Gerado em"],
    ["Credits", "积分", "Crédits", "Créditos", "Crediti", "Créditos"],
    ["Video", "视频", "Vidéo", "Vídeo", "Video", "Vídeo"],
    ["Back to Studio", "返回工作台", "Retour au studio", "Volver al estudio", "Torna allo studio", "Voltar ao estúdio"],
    ["Download", "下载", "Télécharger", "Descargar", "Scarica", "Baixar"],
    ["Your credits and video generation history.", "你的积分与视频生成历史。", "Vos crédits et votre historique de générations.", "Tus créditos y tu historial de generaciones.", "I tuoi crediti e la cronologia delle generazioni.", "Seus créditos e seu histórico de gerações."],
    ["Loading…", "加载中…", "Chargement…", "Cargando…", "Caricamento…", "Carregando…"],
    ["No videos yet — create one in the Studio.", "还没有视频 — 去工作台制作一个吧。", "Aucune vidéo pour l'instant — créez-en une dans le studio.", "Aún no hay vídeos — crea uno en el estudio.", "Ancora nessun video — creane uno nello studio.", "Ainda não há vídeos — crie um no estúdio."],
    ["Your video history could not be loaded right now.", "暂时无法加载你的视频历史。", "Impossible de charger votre historique pour le moment.", "No se pudo cargar tu historial de vídeos en este momento.", "Impossibile caricare subito la cronologia dei video.", "Não foi possível carregar seu histórico de vídeos agora."],
    ["Please", "请", "Veuillez", "Por favor,", "Per favore,", "Por favor,"],
    ["sign in", "登录", "vous connecter", "iniciar sesión", "accedere", "entrar"],
    ["to view your account and video history.", "即可查看你的账户与视频历史。", "pour consulter votre compte et votre historique.", "para ver tu cuenta y tu historial.", "per visualizzare account e cronologia.", "para ver sua conta e seu histórico."],
    ["You are signed in with the", "你当前登录的是", "Vous êtes connecté avec le compte", "Has iniciado sesión con la cuenta", "Hai effettuato l'accesso con l'account", "Você está autenticado com a conta"],
    ["studio admin", "工作室管理员", "administrateur du studio", "administrador del estudio", "amministratore dello studio", "administrador do estúdio"],
    ["account, which has no personal credits or video history. Please sign in with the customer account to view its credits and generations.", "账户，该账户没有个人积分与视频历史。请用客户账号登录后查看其积分与生成记录。", "qui n'a ni crédits ni historique personnels. Veuillez vous connecter avec le compte client pour les consulter.", "que no tiene créditos ni historial personales. Inicia sesión con la cuenta de cliente para verlos.", "che non ha crediti né cronologia personali. Accedi con l'account cliente per visualizzarli.", "que não tem créditos nem histórico pessoais. Entre com a conta de cliente para vê-los."],

    /* ---- 登录页 login.html ---- */
    ["Customer Sign In", "客户登录", "Connexion client", "Inicio de sesión del cliente", "Accesso clienti", "Login do cliente"],
    ["Sign in - Invitation Promo Studio", "登录 - Invitation Promo Studio", "Connexion - Invitation Promo Studio", "Iniciar sesión - Invitation Promo Studio", "Accedi - Invitation Promo Studio", "Entrar - Invitation Promo Studio"],
    ["Email", "邮箱", "E-mail", "Correo", "E-mail", "E-mail"],
    ["Password", "密码", "Mot de passe", "Contraseña", "Password", "Senha"],
    ["LOGIN", "登录", "SE CONNECTER", "ENTRAR", "ACCEDI", "ENTRAR"],
    ["Forgot your password?", "忘记密码？", "Mot de passe oublié ?", "¿Olvidaste tu contraseña?", "Password dimenticata?", "Esqueceu sua senha?"],
    ["Sign in with your account to create and manage your product videos.", "登录你的账号即可创建和管理产品视频。", "Connectez-vous pour créer et gérer vos vidéos produit.", "Inicia sesión para crear y gestionar tus vídeos de producto.", "Accedi per creare e gestire i tuoi video prodotto.", "Entre na sua conta para criar e gerenciar seus vídeos de produto."],
    ["Please enter your email and password.", "请输入邮箱和密码。", "Veuillez saisir votre e-mail et votre mot de passe.", "Introduce tu correo y contraseña.", "Inserisci e-mail e password.", "Informe seu e-mail e senha."],
    ["Invalid email or password.", "邮箱或密码错误。", "E-mail ou mot de passe incorrect.", "Correo o contraseña incorrectos.", "E-mail o password non corretti.", "E-mail ou senha incorretos."],
    ["Network error. Please try again.", "网络错误，请稍后再试。", "Erreur réseau. Veuillez réessayer.", "Error de red. Inténtalo de nuevo.", "Errore di rete. Riprova.", "Erro de rede. Tente novamente."],
    ["Sign-in service is temporarily unavailable. Please try again.", "登录服务暂时不可用，请稍后再试。", "Le service de connexion est temporairement indisponible. Veuillez réessayer.", "El servicio de inicio de sesión no está disponible temporalmente. Inténtalo de nuevo.", "Il servizio di accesso è temporaneamente non disponibile. Riprova.", "O serviço de login está temporariamente indisponível. Tente novamente."],
    ["This account has been disabled. Please contact support.", "该账号已被停用，请联系客服。", "Ce compte a été désactivé. Contactez l'assistance.", "Esta cuenta ha sido desactivada. Contacta con soporte.", "Questo account è stato disattivato. Contatta l'assistenza.", "Esta conta foi desativada. Fale com o suporte."],
    ["SIGNING IN…", "登录中…", "CONNEXION…", "INICIANDO SESIÓN…", "ACCESSO IN CORSO…", "ENTRANDO…"],
    ["Your password is managed on the JanicePaper website. To reset it, you'll be taken to JanicePaper.com, where you can recover your password using your registered email address. Continue to JanicePaper now?", "密码由 JanicePaper 官网管理。\n\n重置密码将跳转到 JanicePaper.com，使用注册邮箱即可找回。\n\n现在前往 JanicePaper 吗？", "Votre mot de passe est géré sur le site JanicePaper.\n\nPour le réinitialiser, vous serez redirigé vers JanicePaper.com, où vous pourrez le récupérer avec votre adresse e-mail enregistrée.\n\nContinuer vers JanicePaper ?", "Tu contraseña se gestiona en el sitio web de JanicePaper.\n\nPara restablecerla, irás a JanicePaper.com, donde podrás recuperarla con tu correo electrónico registrado.\n\n¿Continuar a JanicePaper?", "La password è gestita sul sito JanicePaper.\n\nPer reimpostarla verrai reindirizzato a JanicePaper.com, dove potrai recuperarla con la tua e-mail registrata.\n\nContinuare verso JanicePaper?", "Sua senha é gerenciada no site JanicePaper.\n\nPara redefini-la, você será levado a JanicePaper.com, onde poderá recuperá-la com seu e-mail registrado.\n\nContinuar para JanicePaper?"],

    /* ---- 使用记录页 records.html（中文源键） ---- */
    ["生成记录 · Studio", "生成记录 · Studio", "Historique des générations · Studio", "Historial de generaciones · Studio", "Cronologia generazioni · Studio", "Histórico de gerações · Studio"],
    ["生成记录", "生成记录", "Historique des générations", "Historial de generaciones", "Cronologia generazioni", "Histórico de gerações"],
    ["视图", "视图", "Vue", "Vista", "Vista", "Visualização"],
    ["我的记录", "我的记录", "Mes générations", "Mis registros", "Le mie generazioni", "Meus registros"],
    ["运营方（全量）", "运营方（全量）", "Opérateur (global)", "Operador (todo)", "Operatore (tutto)", "Operador (tudo)"],
    ["访问口令", "访问口令", "Clé d'accès", "Clave de acceso", "Chiave di accesso", "Chave de acesso"],
    ["输入后台访问口令", "输入后台访问口令", "Saisir la clé d'accès", "Introduce la clave de acceso", "Inserisci la chiave di accesso", "Digite a chave de acesso"],
    ["客户ID", "客户ID", "ID client", "ID de cliente", "ID cliente", "ID do cliente"],
    ["留空=全部", "留空=全部", "Vide = tous", "Vacío = todos", "Vuoto = tutti", "Vazio = todos"],
    ["刷新", "刷新", "Actualiser", "Actualizar", "Aggiorna", "Atualizar"],
    ["返回工作台", "返回工作台", "Retour au studio", "Volver al estudio", "Torna allo studio", "Voltar ao estúdio"],
    ["生成时间", "生成时间", "Date", "Fecha", "Data", "Data"],
    ["客户", "客户", "Client", "Cliente", "Cliente", "Cliente"],
    ["模板", "模板", "Modèle", "Plantilla", "Modello", "Modelo"],
    ["点数", "点数", "Points", "Puntos", "Punti", "Pontos"],
    ["成片", "成片", "Vidéo finale", "Vídeo final", "Video finale", "Vídeo final"],
    ["加载中…", "加载中…", "Chargement…", "Cargando…", "Caricamento…", "Carregando…"],
    ["无数据", "无数据", "Aucune donnée", "Sin datos", "Nessun dato", "Sem dados"],
    ["暂无生成记录", "暂无生成记录", "Aucune génération pour le moment", "Aún no hay registros", "Nessuna generazione per ora", "Nenhum registro por enquanto"],
    ["共", "共", "Total", "Total", "Totale", "Total"],
    ["条生成记录", "条生成记录", "générations", "registros de generación", "generazioni", "registros de geração"],
    ["每段消耗", "每段消耗", "Coût par vidéo", "Costo por vídeo", "Costo per video", "Custo por vídeo"],
    ["20 点", "20 点", "20 points", "20 puntos", "20 punti", "20 pontos"],
    ["（运营方全量视图）", "（运营方全量视图）", "(Vue opérateur global)", "(Vista de operador: todo)", "(Vista operatore: tutto)", "(Visão do operador: tudo)"],
    ["（客户本人视图）", "（客户本人视图）", "(Vue client)", "(Vista del cliente)", "(Vista cliente)", "(Visão do cliente)"],
    ["成片生成中 / 未关联", "成片生成中 / 未关联", "Vidéo en cours / non associée", "Vídeo en curso / sin asociar", "Video in generazione / non associato", "Vídeo em produção / não associado"],
    ["成片文件保存在服务器，客户不下载也会保留。点击文件名可预览，点「下载」另存。", "成片文件保存在服务器，客户不下载也会保留。点击文件名可预览，点「下载」另存。", "Les fichiers restent sur le serveur même sans téléchargement. Cliquez sur le nom pour prévisualiser, sur « Télécharger » pour enregistrer.", "Los vídeos se guardan en el servidor aunque no se descarguen. Haz clic en el nombre para previsualizar y en «Descargar» para guardar.", "I video restano sul server anche senza download. Clicca sul nome per l'anteprima e su «Scarica» per salvare.", "Os vídeos ficam no servidor mesmo sem download. Clique no nome para visualizar e em «Baixar» para salvar."],
    ["请输入后台访问口令以查看全量记录。", "请输入后台访问口令以查看全量记录。", "Saisissez la clé d'accès pour voir tous les enregistrements.", "Introduce la clave de acceso para ver todos los registros.", "Inserisci la chiave di accesso per vedere tutti i record.", "Digite a chave de acesso para ver todos os registros."],
    ["未识别到登录身份：请在上方切换到「运营方（全量）」并输入访问口令，或先登录账号后查看「我的记录」。", "未识别到登录身份：请在上方切换到「运营方（全量）」并输入访问口令，或先登录账号后查看「我的记录」。", "Identité non reconnue : basculez sur « Opérateur (global) » et saisissez la clé d'accès, ou connectez-vous pour voir « Mes générations ».", "Identidad no reconocida: cambia a «Operador (todo)» e introduce la clave de acceso, o inicia sesión para ver «Mis registros».", "Identità non riconosciuta: passa a «Operatore (tutto)» e inserisci la chiave di accesso, oppure accedi per vedere «Le mie generazioni».", "Identidade não reconhecida: mude para «Operador (tudo)» e digite a chave de acesso, ou entre na conta para ver «Meus registros»."],
    ["下载", "下载", "Télécharger", "Descargar", "Scarica", "Baixar"]
  ];

  /* 参数化模式（整段文本命中正则后按语言替换，$1/$2 为捕获组） */
  var P = [
    [/^Could not upload (.*): (.*)$/, { zh: "上传 $1 失败：$2", fr: "Impossible de téléverser $1 : $2", es: "No se pudo subir $1: $2", it: "Impossibile caricare $1: $2", pt: "Não foi possível enviar $1: $2" }],
    [/^You can add up to (\d+) photos for this template - the rest were skipped\.$/, { zh: "此模板最多可添加 $1 张照片，其余已跳过。", fr: "Vous pouvez ajouter jusqu'à $1 photos pour ce modèle — le reste a été ignoré.", es: "Puede añadir hasta $1 fotos para esta plantilla; el resto se omitió.", it: "Puoi aggiungere fino a $1 foto per questo modello; le altre sono state ignorate.", pt: "Você pode adicionar até $1 fotos para este modelo; as demais foram ignoradas." }],
    [/^Your video could not be created: (.*)$/, { zh: "视频生成失败：$1", fr: "La vidéo n'a pas pu être créée : $1", es: "No se pudo crear tu vídeo: $1", it: "Il video non è stato creato: $1", pt: "Não foi possível criar seu vídeo: $1" }],
    [/^Could not start a session: (.*)$/, { zh: "无法开始会话：$1", fr: "Impossible de démarrer une session : $1", es: "No se pudo iniciar una sesión: $1", it: "Impossibile avviare una sessione: $1", pt: "Não foi possível iniciar uma sessão: $1" }],
    [/^Upload failed: (.*)$/, { zh: "上传失败：$1", fr: "Échec du téléversement : $1", es: "Error al subir: $1", it: "Caricamento non riuscito: $1", pt: "Falha no envio: $1" }],
    [/^Added — “(.*)”$/, { zh: "已添加 — “$1”", fr: "Ajouté — « $1 »", es: "Añadido — “$1”", it: "Aggiunto — “$1”", pt: "Adicionado — “$1”" }],
    [/^Uploading “(.*)”…$/, { zh: "正在上传“$1”…", fr: "Téléversement de « $1 »…", es: "Subiendo “$1”…", it: "Caricamento di “$1”…", pt: "Enviando “$1”…" }],
    [/^My Music: (.*)$/, { zh: "我的音乐：$1", fr: "Ma musique : $1", es: "Mi música: $1", it: "La mia musica: $1", pt: "Minha música: $1" }],
    [/^Applying the camera work of “(.*)”…$/, { zh: "正在应用“$1”的运镜…", fr: "Application des mouvements de caméra de « $1 »…", es: "Aplicando los movimientos de cámara de “$1”…", it: "Applicazione dei movimenti di camera di “$1”…", pt: "Aplicando os movimentos de câmera de “$1”…" }],
    [/^Please fill in the required text: (.*)$/, { zh: "请先填写必填文字：$1", fr: "Veuillez remplir les textes obligatoires : $1", es: "Rellena los textos obligatorios: $1", it: "Compila i testi obbligatori: $1", pt: "Preencha os textos obrigatórios: $1" }],
    [/^([\d.]+) seconds$/, { zh: "$1 秒", fr: "$1 secondes", es: "$1 segundos", it: "$1 secondi", pt: "$1 segundos" }],
    [/^([\d.]+)-second video$/, { zh: "$1 秒视频", fr: "vidéo de $1 s", es: "vídeo de $1 s", it: "video di $1 s", pt: "vídeo de $1 s" }],
    [/^Showcases all (.*)$/, { zh: "展示全部 $1", fr: "Présente les $1", es: "Muestra todo: $1", it: "Mostra tutto: $1", pt: "Mostra tudo: $1" }],
    [/^([0-9+\u2013\-]+) photos$/, { zh: "$1 张照片", fr: "$1 photos", es: "$1 fotos", it: "$1 foto", pt: "$1 fotos" }],
    [/^(\d+) pieces shown one by one$/, { zh: "$1 件设计逐一展示", fr: "$1 créations présentées une par une", es: "$1 piezas mostradas una por una", it: "$1 pezzi mostrati uno per uno", pt: "$1 peças mostradas uma a uma" }],
    [/^读取失败：(.*)$/, { fr: "Échec de lecture : $1", es: "Error al leer: $1", it: "Errore di lettura: $1", pt: "Falha ao ler: $1" }],
    [/^网络错误：(.*)$/, { fr: "Erreur réseau : $1", es: "Error de red: $1", it: "Errore di rete: $1", pt: "Erro de rede: $1" }]
  ];

  /* 构建各语言字典 */
  var DICT = {};
  LANGS.forEach(function (l) { if (l !== "en") DICT[l] = {}; });
  E.forEach(function (row) {
    for (var i = 1; i < LANGS.length; i++) {
      if (row[i]) DICT[LANGS[i]][row[0]] = row[i];
    }
  });

  function lookupExact(key) {
    var l = curLang();
    if (l === "en") return null;
    var d = DICT[l];
    return d && d[key] !== undefined ? d[key] : null;
  }
  function lookupPattern(key) {
    var l = curLang();
    if (l === "en") return null;
    for (var i = 0; i < P.length; i++) {
      if (P[i][0].test(key)) {
        var t = P[i][1][l];
        if (t) return key.replace(P[i][0], t);
      }
    }
    return null;
  }

  /* JS 侧显示时翻译：先精确、后模式 */
  window.jpStudioMsg = function (s) {
    s = String(s == null ? "" : s);
    if (curLang() === "en") return s;
    var key = s.replace(/\s+/g, " ").trim();
    if (!key) return s;
    var tr = lookupExact(key);
    if (tr == null) tr = lookupPattern(key);
    if (tr == null) return s;
    return s.replace(s.trim(), tr);
  };
  window.jpStudioT = window.jpStudioMsg;

  /* DOM 文本节点翻译 */
  function handleNode(n) {
    if (!n || n.nodeType !== 3) return;
    var raw = n.nodeValue;
    if (!raw || !raw.trim()) return;
    var key = raw.replace(/\s+/g, " ").trim();
    var l = curLang();
    var tr = null;
    if (l === "en") {
      /* 英文模式：把被翻译过的节点还原成原文 */
      if (n.__jpOrig !== undefined && raw === n.__jpTr && raw !== n.__jpOrig) {
        if (n.nodeValue !== n.__jpOrig) n.nodeValue = n.__jpOrig;
        n.__jpTr = undefined;
      }
      return;
    }
    tr = lookupExact(key);
    if (tr == null && n.__jpOrig !== undefined) {
      var okey = n.__jpOrig.replace(/\s+/g, " ").trim();
      if (raw === n.__jpTr) {
        tr = lookupExact(okey);            /* 语言切换：按原文重译 */
        if (tr == null) { n.__jpOrig = undefined; }
      } else {
        n.__jpOrig = undefined;            /* 业务脚本写入了新内容 */
        tr = lookupExact(key);
      }
    }
    if (tr == null) tr = lookupPattern(key);
    if (tr != null) {
      if (n.__jpOrig === undefined) n.__jpOrig = raw;
      n.__jpTr = tr;
      var nv = raw.replace(raw.trim(), tr);
      if (n.nodeValue !== nv) n.nodeValue = nv;
    }
  }

  function walkText(root) {
    var tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    var n;
    while ((n = tw.nextNode())) {
      var p = n.parentNode;
      if (p && (p.nodeName === "SCRIPT" || p.nodeName === "STYLE")) continue;
      handleNode(n);
    }
  }

  /* placeholder / title / aria-label 属性 */
  function walkAttrs(root) {
    var els = root.querySelectorAll("[placeholder],[title],[aria-label]");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      ["placeholder", "title", "aria-label"].forEach(function (a) {
        var v = el.getAttribute && el.getAttribute(a);
        if (!v) return;
        var tr = lookupExact(v.replace(/\s+/g, " ").trim());
        if (tr == null) tr = lookupPattern(v.trim());
        if (tr != null) el.setAttribute(a, tr);
      });
    }
  }

  var applying = false;
  window.__jpApplyStudioLang = function () {
    if (applying || !document.documentElement) return;
    applying = true;
    try {
      walkText(document.documentElement);
      walkAttrs(document.documentElement);
    } finally {
      applying = false;
    }
  };

  /* MutationObserver：任何动态写入的文本即时翻译 */
  var pending = false;
  function schedule() {
    if (pending || applying) return;
    pending = true;
    (window.requestAnimationFrame || setTimeout)(function () {
      pending = false;
      window.__jpApplyStudioLang();
    });
  }
  var mo = null;
  function start() {
    if (mo || !window.MutationObserver) return;
    mo = new MutationObserver(function (records) {
      if (applying) return;
      for (var i = 0; i < records.length; i++) {
        var r = records[i];
        if (r.type === "characterData") { handleNode(r.target); continue; }
        var added = r.addedNodes || [];
        for (var j = 0; j < added.length; j++) {
          var nd = added[j];
          if (nd.nodeType === 3) handleNode(nd);
          else if (nd.nodeType === 1 && nd.nodeName !== "SCRIPT" && nd.nodeName !== "STYLE") {
            walkText(nd); walkAttrs(nd);
          }
        }
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { start(); window.__jpApplyStudioLang(); });
  } else {
    start();
    window.__jpApplyStudioLang();
  }
})();
