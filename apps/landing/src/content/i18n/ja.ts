import type { Copy } from './copy-type';

export const ja: Copy = {
  brandName: 'Crystal',
  metadataTitle: 'Crystal: Mac向けのAIデザインツール',
  metadataDescription:
    'Crystalは、AIエージェントを内蔵した無料のオープンソースデザインツール。ClaudeやChatGPTでインターフェースをデザインできます。Mac版をダウンロード。',
  navigationLabel: 'メインナビゲーション',
  menuLabel: 'メニュー',
  navigationAction: 'ダウンロード',
  sourceAction: 'GitHub',
  sourceHref: 'https://github.com/crystal-inc/crystal',
  xHandle: '@crystal_dsgn',
  xHref: 'https://x.com/crystal_dsgn',
  skipLink: '本文へスキップ',
  navigation: {
    product: {
      label: '製品',
      footer: [
        { label: 'すべてのドキュメント', href: '/docs' },
        { label: 'Mac版をダウンロード', href: '/download' },
      ],
    },
    menus: [
      {
        label: 'リソース',
        links: [
          { label: 'ドキュメント', href: '/docs' },
          { label: 'ブログ', href: '/blog' },
          { label: 'GitHub', href: 'https://github.com/crystal-inc/crystal' },
        ],
      },
    ],
    links: [
      { label: '料金', href: '/pricing' },
      { label: 'お問い合わせ', href: '/contact' },
    ],
  },
  framer: {
    hero: {
      title: 'エージェントを内蔵した、\nデザインツール。',
      description:
        'エージェントとすばやく試行錯誤。主導権はあなたのまま。\n本物のレイヤー、フレーム、コンポーネントで作業するので、どの変更も自由に編集できます。',
      primaryAction: 'Mac版をダウンロード',
      secondaryAction: 'チームに相談する',
      contactHref: '/contact',
      editorAlt:
        'Crystalのエディタ：エージェントがキャンバス上でブランドアイデンティティを組み立てている。ムードボードからランディングページ、その展開まで',
    },
  },
  agentSection: {
    title: 'エージェントとデザインする。',
    lead: '画面を言葉で伝えれば、本物のレイヤーでキャンバスに組み上げます。',
    window: {
      alt: 'Crystalのエージェントがキャンバス上でLumenの料金ページを作りながら、チャットで変更内容を報告している',
    },
    terminal: {
      alt: 'ターミナルのClaude Codeが、MCP経由でCrystalに同じページを作っている',
    },
    modes: {
      label: 'エージェントが動く場所',
      chat: 'チャットで作る',
      mcp: 'MCP',
    },
  },
  directions: {
    title: 'あらゆる方向性を試す。',
    lead: 'スタイルをひとつ頼めば、十数案。合うものだけを残せます。',
    keysLabel: 'ひとつのボタンを、さまざまなスタイルで',
    button: '無料で始める',
    variants: [
      { id: 'pill', name: 'ピル' },
      { id: 'ghost', name: 'ゴースト' },
      { id: 'cobalt', name: 'コバルト' },
      { id: 'shader', name: 'シェーダー' },
      { id: 'arrow', name: '矢印' },
      { id: 'focus', name: 'フォーカス' },
      { id: 'large', name: 'ラージ' },
      { id: 'soft', name: 'ソフト' },
      { id: 'mark', name: 'マーク' },
      { id: 'outline', name: 'アウトライン' },
    ],
    generated: [
      { id: 'square', name: 'スクエア' },
      { id: 'link', name: 'リンク' },
      { id: 'badge', name: 'バッジ' },
      { id: 'gradient', name: 'グラデーション' },
      { id: 'raised', name: 'レイズド' },
      { id: 'mono', name: 'モノ' },
      { id: 'split', name: 'スプリット' },
      { id: 'dashed', name: '破線' },
    ],
  },
  effects: {
    title: '限界のないキャンバス。',
    lead: 'エージェントがGPUプログラムを書き、Crystalのネイティブレンダラーで直接動かします。',
    panelsLabel: 'GPUエフェクト',
    items: [
      {
        id: 'light',
        name: '塗り',
        description: '塗りパネルでは作れない光、粒子感、色。',
      },
      {
        id: 'flow',
        name: 'モーション',
        description: 'キャンバス上で、1フレームずつ動くエフェクト。',
      },
      {
        id: 'lens',
        name: 'インタラクション',
        description:
          'ポインターに反応するサーフェス。カーソルを重ねてみてください。',
      },
    ],
  },
  toolkit: {
    title: 'デザインツールに求める機能は、すべて。',
    lead: 'コンポーネント、トークン、オートレイアウト。そばにはエージェントも。',
    agentAlt:
      'Crystal のエディタ：Lumen の料金ページがフレームごとに組み上がり、レイヤーが追加されるたびに一覧され、最後にプランカードが選択されてコンポーネントのプロパティが表示される',
    rows: [
      {
        id: 'agent',
        capability:
          '本物のレイヤー、フレーム、コンポーネントを編集するエージェント',
        detail: '作ったものは、そのまま手で編集できます。',
      },
      {
        id: 'mcp',
        capability: '自分のエージェント向けの、無料・無制限のMCP',
        detail:
          'Claude Code、Cursor、自作のエージェントを同じキャンバスにつなげます。',
      },
      {
        id: 'plan',
        capability: '契約中のClaudeやChatGPTのプランでそのまま動く',
        detail: 'クレジットの購入も、追加の請求もありません。',
      },
      {
        id: 'components',
        capability: 'コンポーネント、バリアント、トークン',
        detail:
          'メインコンポーネントを変えれば、すべてのインスタンスが追従します。',
      },
      {
        id: 'layout',
        capability: 'オートレイアウト、制約、カラムグリッド',
        detail: 'フレームは思いどおりにリサイズされます。',
      },
      {
        id: 'themes',
        capability: 'ひとつのトークンセットからライト・ダークテーマ',
        detail:
          '色はトークンに結びついたまま。手でコピーすることはありません。',
      },
    ],
  },
  faq: {
    title: 'よくある質問。',
    lead: '乗り換え前に、デザイナーが知りたいこと。',
    items: [
      {
        question: 'Crystalとは？',
        answer:
          'AIエージェントと一緒に使うことを前提に、ゼロから作ったインターフェースのデザインツールです。あなたとエージェントは同じキャンバスの、同じレイヤー、フレーム、コンポーネントで作業するので、エージェントが作ったものもそのまま自分で編集できます。',
      },
      {
        question: 'Figmaとの違いは？',
        answer:
          'コンポーネント、バリアント、トークン、オートレイアウト、制約は期待どおりに動くので、使い心地は見慣れたものです。違いは、Crystalが最初からエージェントが作業できるように作られていること。さらにネイティブレンダラーにより、普通のエディタでは描けないエフェクトをエージェントがGPUプログラムとして書けます。',
      },
      {
        question: 'コードの知識は必要？',
        answer:
          'いいえ。欲しいものを伝えれば、エージェントが本物のレイヤーで組み立てます。仕上げは、ほかのデザインツールと同じように手作業で。',
      },
      {
        question: 'エージェントはどのAIで動く？',
        answer:
          'すでに契約しているClaudeまたはChatGPTのプランで動きます。クレジットの購入も、追加の請求もありません。Crystalの無料・無制限のMCPサーバーを通じて、Claude Code、Cursor、自作のエージェントをつなぐこともできます。',
      },
      {
        question: 'GPUエフェクトとは？',
        answer:
          'エージェントが塗りやエフェクトのために書く小さなプログラムで、Crystalのレンダラーで動きます。光、粒子感、モーション、ポインターに反応するサーフェスなど。公開された値はすべて、プロパティパネルで調整できるコントロールになります。',
      },
      {
        question: 'Figmaのファイルは使える？',
        answer: 'はい。CrystalはFigmaのファイルを読み込めます。',
      },
      {
        question: 'ファイルはどこに保存される？',
        answer:
          'あなたのMacの中です。Crystalはローカルアプリで、ファイルはディスク上のライブラリに保存され、接続なしで開けます。ファイルの内容がCrystalのサーバーに送られることはありません。AIプロバイダーが受け取るのは、エージェントが送った内容だけです。',
      },
      {
        question: '無料で使える？',
        answer:
          'はい。すべての機能が無料です。シート数もプランもありません。ソースコードはGNU AGPL v3でGitHubに公開しています。CrystalはApple SiliconでもIntelでも、すべてのMacで動きます。Windows版も開発中です。',
      },
    ],
  },
  download: {
    metadataTitle: 'Crystalをダウンロード',
    metadataDescription:
      'Apple SiliconまたはIntel搭載Mac向けに、Crystalの最新安定版を入手できます。',
    heading: 'Crystalをダウンロード。',
    headingLead: 'あなたのMacのために。',
    lead: '無料のオープンソース。Apple SiliconとIntelに対応。',
    version: 'バージョン',
    feedback: 'バグを見つけたら',
    feedbackAction: 'お知らせください',
  },
  downloadSection: {
    title: '今日から、デザインを始めよう。',
    lead: 'ベータ版は、Apple SiliconでもIntelでも、すべてのMacで無料です。',
    action: 'ベータ版をダウンロード',
    windowsNote: 'WindowsやLinuxをお使いですか？対応を進めています。',
  },
  contact: {
    metadataTitle: 'お問い合わせ - Crystal',
    metadataDescription:
      'Crystalチームへのお問い合わせは hello@crystal.design へ。サポートは support@crystal.design、バグ報告はGitHubで受け付けています。',
    heading: 'お問い合わせ。',
    headingLead: 'チームに直接どうぞ。',
    message: {
      label: 'Crystalチームにメッセージを送る',
      window: '新規メッセージ',
      to: 'hello@crystal.design',
      subjectLabel: '件名',
      subject: 'デザイナーからのご連絡',
      bodyLabel: 'メッセージ',
      bodyPlaceholder:
        '何をデザインしているか、Crystalに期待すること、チームでの使い方などを教えてください。',
      send: '送信',
      sendNote: 'メールアプリが開きます',
    },
    channelsLabel: 'そのほかの連絡方法',
    xLabel: 'Xでメッセージを送る',
    support: {
      label: 'アプリで困ったら',
      address: 'support@crystal.design',
    },
    bug: {
      label: 'バグを見つけたら',
      action: 'GitHubで報告する',
      href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
    },
  },
  pricing: {
    metadataTitle: '料金 - Crystal',
    metadataDescription:
      'Crystalは無料のオープンソース。シート数もプランもクレジットもありません。エージェントは契約中のAIプランで動き、ソースコードはGNU AGPL v3でGitHubに公開しています。',
    heading: '料金。',
    headingLead: '無料で使えます。',
    question: '料金は？',
    title: 'Crystalは無料で使えて、\nしかもオープンソースです。',
    lead: 'シート数も、プランも、クレジットもなし。ダウンロードして、コードを読んで、自分のものに。',
    sourceAction: 'GitHubで見る',
    downloadAction: 'Mac版をダウンロード',
  },
  footer: {
    copyright: 'Crystal',
    columns: [
      {
        title: '製品',
        links: [
          { label: 'ダウンロード', href: '/download' },
          { label: '料金', href: '/pricing' },
        ],
      },
      {
        title: 'リソース',
        links: [
          { label: 'ドキュメント', href: '/docs' },
          { label: 'ブログ', href: '/blog' },
          { label: 'お問い合わせ', href: '/contact' },
        ],
      },
      {
        title: 'コミュニティ',
        links: [
          {
            label: 'GitHub',
            href: 'https://github.com/crystal-inc/crystal',
            external: true,
          },
          { label: 'X', href: 'https://x.com/crystal_dsgn', external: true },
          {
            label: 'バグを報告',
            href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
            external: true,
          },
        ],
      },
      {
        title: '法的情報',
        links: [
          { label: '利用規約', href: '/terms' },
          { label: 'プライバシーポリシー', href: '/privacy' },
        ],
      },
    ],
  },
  blog: {
    navigationLabel: 'ブログ',
    navigationNew: '新着',
    heading: 'ブログ。',
    lead: 'Crystalを作るメンバーから。製品の仕組み、リリースしたもの、その理由。',
    metadataTitle: 'ブログ - Crystal',
    metadataDescription:
      'AIエージェントを内蔵したデザインツール、Crystalのチームによる製品ノート、リリース情報、デザインの考え方。',
    empty: 'まだ記事はありません。最初の記事を準備中です。',
    allPosts: 'すべての記事',
    rss: 'RSS',
    draft: '下書き',
  },
  docs: {
    title: 'ドキュメント',
    heading: 'ドキュメント。',
    lead: 'Crystalの使い方。キャンバス、エージェント、ファイルについて。',
    metadataTitle: 'ドキュメント - Crystal',
    metadataDescription:
      'AIエージェントを内蔵したデザインツール、Crystalの使い方。フレームとオートレイアウト、コンポーネント、トークン、内蔵エージェント、MCPでの自分のエージェントの接続、ファイルについて。',
    sidebarLabel: 'ドキュメントのページ',
    breadcrumbLabel: 'パンくずリスト',
    pagerLabel: 'ほかのドキュメント',
    tocLabel: 'このページの内容',
    searchLabel: 'ドキュメントを検索',
    searchPlaceholder: 'ドキュメントを検索…',
    searchEmpty: '一致するページがありません。言葉を減らしてみてください。',
    startHere: 'はじめに',
    previous: '前へ',
    next: '次へ',
    callouts: { note: '補足', tip: 'ヒント', warning: '注意' },
  },
  docPages: {
    editor: {
      title: 'キャンバス',
      description: 'エディタで描き、レイアウトし、デザインシステムを作る。',
      pages: {
        'frames-and-auto-layout': {
          title: 'フレームとオートレイアウト',
          menuLabel: 'フレームとオートレイアウト',
          description:
            'レイヤーをフレームにまとめ、オートレイアウトでサイズと間隔を整える。',
        },
        vectors: {
          title: 'ベクター',
          menuLabel: 'ベクター編集',
          description: 'パスを描いて編集し、図形を組み合わせる。',
        },
        components: {
          title: 'コンポーネント',
          description:
            'デザインをコンポーネントにして、インスタンスとして再利用する。',
        },
        programs: {
          title: 'プログラム',
          menuLabel: 'プログラムとシェーダー',
          description:
            'エージェントが書くシェーダーの塗りとエフェクト。ノブで調整できます。',
        },
        'design-tokens': {
          title: 'デザイントークン',
          description:
            '色、サイズ、文字をトークンに。ライト、ダークなどのテーマにも対応。',
        },
      },
    },
    agents: {
      title: 'エージェントと作業する',
      description:
        '内蔵エージェントでデザインするか、自分のエージェントをつなぐ。',
      pages: {
        'built-in-agent': {
          title: '内蔵エージェント',
          description:
            '画面を言葉で伝えれば、エージェントが本物のレイヤーでキャンバスに組み上げます。',
        },
        'connect-your-agent': {
          title: '自分のエージェントをつなぐ',
          menuLabel: '手持ちのエージェントを使う',
          description:
            'Claude Code、Codex、Cursorなど、あらゆるMCPクライアントでキャンバスを編集。',
        },
        'crystal-format': {
          title: '.crystal形式',
          description: 'エージェントがデザインを読み書きするテキスト形式。',
        },
      },
    },
    files: {
      title: 'ファイルと書き出し',
      description: '作品を保存し、取り込み、送り出す。',
      pages: {
        'files-and-pages': {
          title: 'ファイルとページ',
          menuLabel: 'ファイルとページ',
          description: 'Crystalのファイルがページとキャンバスをどう持つか。',
        },
        import: {
          title: '読み込み',
          menuLabel: 'Figmaやウェブから読み込む',
          description:
            'Figma、.crystalファイル、ウェブページからファイルを始める。',
        },
        export: {
          title: '書き出し',
          description:
            'デザインを画像、PDF、動画、.crystalファイルとして書き出す。',
        },
        'mac-app': {
          title: 'Macアプリ',
          description: 'Mac上のCrystal。ファイルはあなたのディスクに。',
        },
      },
    },
  },
  blogPosts: {
    'introducing-crystal': {
      title: 'Crystalのご紹介',
      description:
        'AIエージェントを内蔵したデザインツール。あなたとエージェントが、ひとつのキャンバスで同じレイヤーを編集します。',
      author: 'Crystalチーム',
    },
  },
  macDownload: {
    appleSilicon: 'Apple Silicon',
    intel: 'Intel',
    downloadFor: '{chip}版をダウンロード',
    otherVersion: 'ほかのバージョン',
    chooseVersion: 'Macのバージョンを選択',
    chipHint:
      'チップを確認するには、Appleメニュー →「このMacについて」を選びます。',
    unsupported: 'macOSのみ対応しています',
    unavailable: 'Mac用インストーラは一時的に利用できません。',
    tryAgain: '再試行',
  },
  waitlist: {
    metadataTitle: 'ウェイティングリストに登録 — Crystal',
    metadataDescription:
      'AIを内蔵したデザインキャンバス、Crystalのウェイティングリストに登録。メールアドレスを登録いただくと、招待の準備ができ次第ご連絡します。',
    label: '先行アクセス',
    visual: ['次のアイデアのために、', '余白をつくろう。'],
    title: 'ウェイティングリストに登録。',
    description:
      'メールアドレスを登録して、Crystalへの招待を受け取りましょう。',
    formLabel: 'ウェイティングリストに登録',
    emailLabel: 'メールアドレス',
    newsletter: '製品のお知らせを受け取る',
    optional: '（任意）',
    submit: '登録する',
    submitting: '登録中…',
    privacyBefore: '詳しくは',
    privacyLink: 'プライバシーポリシー',
    privacyAfter: 'をご覧ください。',
    successTitle: '登録が完了しました。',
    successDescription: '招待の準備ができたら、メールでお知らせします。',
    successAction: 'Crystalに戻る',
    error: '問題が発生しました。もう一度お試しください。',
  },
  invite: {
    metadataTitle: 'Crystalへの招待',
    label: 'あなたへの招待',
    title: 'Crystalに招待されています。',
    description:
      'メールアドレスを入力すると、アクセス権とMac版のダウンロードリンクが届きます。',
    formLabel: 'Crystalへのアクセスを取得',
    emailLabel: 'メールアドレス',
    submit: 'アクセスを取得',
    submitting: '処理中…',
    loadingTitle: 'Crystalへの招待',
    loading: '招待を開いています…',
    unavailableTitle: 'この招待は利用できません。',
    unavailable: '招待した方に、新しい招待を依頼してください。',
    failedTitle: '招待を開けませんでした。',
    retry: 'しばらくしてから、もう一度お試しください。',
    submitFailed: 'リクエストを送信できませんでした。',
    invalidEmail: '有効なメールアドレスを入力してください。',
    tryAgain: '再試行',
    confirmation: 'メールを確認してください',
  },
  common: {
    home: 'Crystalホーム',
    footerLabel: 'フッター',
    legalLabel: '法的情報',
    terms: '利用規約',
    privacy: 'プライバシー',
    goBack: '戻る',
    language: '言語',
    notFoundTitle: 'ページが見つかりません。',
    notFoundLead: 'お探しのページはここにはありません。',
    notFoundAction: 'Crystalに戻る',
  },
} as const;
