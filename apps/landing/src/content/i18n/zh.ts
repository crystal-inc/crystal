import type { Copy } from './copy-type';

export const zh: Copy = {
  brandName: 'Crystal',
  metadataTitle: 'Crystal: 开源 AI 设计工具',
  metadataDescription:
    'Crystal 是一款内置 AI 智能体的免费开源设计工具。用 Claude Code、Codex、Gemini CLI 等数十种智能体设计界面。下载 Mac 版。',
  navigationLabel: '主导航',
  menuLabel: '菜单',
  navigationAction: '下载',
  sourceAction: 'GitHub',
  sourceHref: 'https://github.com/crystal-inc/crystal',
  xHandle: '@crystal_dsgn',
  xHref: 'https://x.com/crystal_dsgn',
  skipLink: '跳到正文',
  navigation: {
    product: {
      label: '产品',
      footer: [
        { label: '全部文档', href: '/docs' },
        { label: '下载 Mac 版', href: '/download' },
      ],
    },
    menus: [
      {
        label: '资源',
        links: [
          { label: '文档', href: '/docs' },
          { label: '博客', href: '/blog' },
          { label: 'GitHub', href: 'https://github.com/crystal-inc/crystal' },
        ],
      },
    ],
    links: [
      { label: '价格', href: '/pricing' },
      { label: '联系我们', href: '/contact' },
    ],
  },
  framer: {
    hero: {
      title: '开源的\n智能体设计编辑器。',
      description:
        '和智能体一起快速迭代，掌控权始终在你手里。\n它们直接在真实的图层、画框和组件中工作，每一处改动你都能继续编辑。',
      primaryAction: '下载 Mac 版',
      secondaryAction: '在 GitHub 上加星标',
      editorAlt:
        'Crystal 编辑器：智能体在画布上设计一个落地页，接着是它的移动版和另外三种主视觉方案',
    },
  },
  agentSection: {
    title: '与智能体一起设计。',
    lead: '描述一个界面，它就在你的画布上用真实图层搭出来。',
    window: {
      alt: 'Crystal 智能体在画布上为 Lumen 搭建价格页，同时在对话中汇报改动',
    },
    terminal: {
      alt: '终端中的 Claude Code 通过 MCP 在 Crystal 里搭建同一页面',
    },
    modes: {
      label: '智能体在哪里工作',
      chat: '在对话中构建',
      mcp: 'MCP',
    },
  },
  directions: {
    title: '每个方向都试一试。',
    lead: '要一种风格，得到十几种。留下合适的那个。',
    keysLabel: '同一个按钮的多种风格',
    button: '免费开始',
    variants: [
      { id: 'pill', name: '胶囊' },
      { id: 'ghost', name: '幽灵' },
      { id: 'cobalt', name: '钴蓝' },
      { id: 'shader', name: '着色器' },
      { id: 'arrow', name: '箭头' },
      { id: 'focus', name: '聚焦' },
      { id: 'large', name: '大号' },
      { id: 'soft', name: '柔和' },
      { id: 'mark', name: '标记' },
      { id: 'outline', name: '描边' },
    ],
    generated: [
      { id: 'square', name: '方形' },
      { id: 'link', name: '链接' },
      { id: 'badge', name: '徽章' },
      { id: 'gradient', name: '渐变' },
      { id: 'raised', name: '浮起' },
      { id: 'mono', name: '等宽' },
      { id: 'split', name: '分栏' },
      { id: 'dashed', name: '虚线' },
    ],
  },
  effects: {
    title: '没有边界的画布。',
    lead: '智能体直接把 GPU 程序写进 Crystal 的原生渲染器。',
    panelsLabel: 'GPU 效果',
    items: [
      {
        id: 'light',
        name: '填充',
        description: '光影、颗粒与色彩，任何填充面板都做不出来。',
      },
      {
        id: 'flow',
        name: '动效',
        description: '会动的效果，逐帧呈现，就在画布上。',
      },
      {
        id: 'lens',
        name: '交互',
        description: '会回应指针的表面。把指针移上去试试。',
      },
    ],
  },
  toolkit: {
    title: '设计工具该有的，都有。',
    lead: '组件、令牌和自动布局。还有智能体与你并肩。',
    agentAlt:
      'Crystal 编辑器：Lumen 的定价页逐个框架搭建，图层随之列出，随后选中一张套餐卡片并显示其组件属性',
    rows: [
      {
        id: 'agent',
        capability: '智能体直接编辑真实的图层、画框和组件',
        detail: '它做出的一切，你都能继续手动编辑。',
      },
      {
        id: 'mcp',
        capability: '为你自己的智能体提供免费、无限量的 MCP',
        detail: '把 Claude Code、Cursor 或你自己的智能体接入同一块画布。',
      },
      {
        id: 'plan',
        capability: '使用你已有的智能体',
        detail:
          'Claude Code、Codex、OpenCode 等另外 37 种。无需购买点数，也没有第二份账单。',
      },
      {
        id: 'components',
        capability: '组件、变体和令牌',
        detail: '修改主组件，所有实例随之更新。',
      },
      {
        id: 'layout',
        capability: '自动布局、约束和栅格',
        detail: '画框按你预期的方式调整尺寸。',
      },
      {
        id: 'themes',
        capability: '一套令牌同时驱动浅色与深色主题',
        detail: '颜色始终绑定在令牌上，从不手动复制。',
      },
    ],
  },
  faq: {
    title: '常见问题。',
    lead: '设计师在切换之前会问的问题。',
    items: [
      {
        question: 'Crystal 是什么？',
        answer:
          '一款界面设计工具，从底层开始就为与 AI 智能体协作而打造。你和智能体在同一块画布上、在同样的图层、画框和组件里工作，所以它做出的一切你都能继续编辑。',
      },
      {
        question: 'Crystal 和 Figma 有什么不同？',
        answer:
          '上手会很熟悉：组件、变体、令牌、自动布局和约束都和你预期的一样。不同之处在于，Crystal 从一开始就是为智能体在其中工作而构建的；它的原生渲染器还能让智能体编写 GPU 程序，做出普通编辑器画不出来的效果。',
      },
      {
        question: '需要会写代码吗？',
        answer:
          '不需要。你描述想要什么，智能体就用真实图层搭出来。之后你可以像在任何设计工具里一样手动调整。',
      },
      {
        question: '智能体用的是哪个 AI？',
        answer:
          '用你已经在用的编程智能体：Claude Code、Codex、Gemini CLI、Mistral Vibe、OpenCode 等数十种，各自用你自己的订阅或 API 密钥登录。无需购买点数，也没有第二份账单。你还可以通过 Crystal 免费、无限量的 MCP 服务器接入任何客户端。',
      },
      {
        question: 'GPU 效果是什么？',
        answer:
          '智能体为填充或效果编写的小程序，在 Crystal 的渲染器中运行：光影、颗粒、动效，以及会响应指针的表面。它暴露的每个参数，都是你可以在属性面板里调节的控件。',
      },
      {
        question: '能导入我的 Figma 文件吗？',
        answer: '可以。Crystal 支持导入 Figma 文件。',
      },
      {
        question: '我的文件保存在哪里？',
        answer:
          '保存在你的 Mac 上。Crystal 是一款本地应用：你的文件存放在磁盘上的资料库中，无需联网即可打开。文件中的任何内容都不会发送到 Crystal 的服务器；你的 AI 服务商只会收到智能体发送给它的内容。',
      },
      {
        question: '免费吗？',
        answer:
          '免费。所有功能都免费，没有席位，也没有付费方案；源代码以 GNU AGPL v3 许可发布在 GitHub 上。Crystal 可在任何 Mac 上运行，无论 Apple Silicon 还是 Intel；Windows 版正在开发中。',
      },
    ],
  },
  download: {
    metadataTitle: '下载 Crystal',
    metadataDescription:
      '获取适用于 Apple Silicon 或 Intel 芯片 Mac 的 Crystal 最新稳定版。',
    heading: '下载 Crystal。',
    headingLead: '为你的 Mac 而生。',
    lead: '免费开源，支持 Apple Silicon 和 Intel。',
    version: '版本',
    feedback: '发现 bug？',
    feedbackAction: '告诉我们',
  },
  downloadSection: {
    title: '今天就开始设计。',
    lead: 'Beta 版在任何 Mac 上免费使用，Apple Silicon 和 Intel 均可。',
    action: '下载 Beta 版',
  },
  waitlist: {
    title: '{system} 版 Crystal。',
    anySystem: 'Windows 和 Linux',
    titleLead: '即将推出。',
    lead: '我们正在开发。留下邮箱，可以下载时我们会通知你。',
    linkLead: '用的是 Windows 或 Linux？',
    join: '加入等候名单',
    joining: '正在加入…',
    joined: '你已加入名单。',
    joinedLead: '准备好后，我们会发邮件到 {email}。',
    failed: '我们无法将你加入等候名单。',
    macLead: '用的是 Mac？',
  },
  contact: {
    metadataTitle: '联系我们 - Crystal',
    metadataDescription:
      '联系 Crystal 团队：发邮件至 hello@crystal.design，在 support@crystal.design 获取帮助，或在 GitHub 上报告 bug。',
    heading: '联系我们。',
    headingLead: '和团队聊聊。',
    message: {
      label: '写信给 Crystal 团队',
      window: '新邮件',
      to: 'hello@crystal.design',
      subjectLabel: '主题',
      subject: '来自一位设计师的问候',
      bodyLabel: '正文',
      bodyPlaceholder:
        '告诉我们你在设计什么、希望 Crystal 能做什么，或者你的团队会怎么用它。',
      send: '发送',
      sendNote: '将在你的邮件应用中打开',
    },
    channelsLabel: '其他联系方式',
    xLabel: '在 X 上联系我们',
    support: {
      label: '应用遇到问题？',
      address: 'support@crystal.design',
    },
    bug: {
      label: '发现 bug？',
      action: '在 GitHub 上报告',
      href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
    },
  },
  pricing: {
    metadataTitle: '价格 - Crystal',
    metadataDescription:
      'Crystal 免费且开源：没有席位，没有付费方案，没有点数。智能体使用你已有的 AI 订阅，源代码以 GNU AGPL v3 许可发布在 GitHub 上。',
    heading: '价格。',
    headingLead: '免费使用。',
    question: '多少钱？',
    title: 'Crystal 可以免费使用，\n而且是开源的。',
    lead: '没有席位，没有付费方案，没有点数。下载它，读读代码，让它为你所用。',
    sourceAction: '去 GitHub 看看',
    downloadAction: '下载 Mac 版',
  },
  footer: {
    copyright: 'Crystal',
    columns: [
      {
        title: '产品',
        links: [
          { label: '下载', href: '/download' },
          { label: '价格', href: '/pricing' },
        ],
      },
      {
        title: '资源',
        links: [
          { label: '文档', href: '/docs' },
          { label: '博客', href: '/blog' },
          { label: '联系我们', href: '/contact' },
        ],
      },
      {
        title: '社区',
        links: [
          {
            label: 'GitHub',
            href: 'https://github.com/crystal-inc/crystal',
            external: true,
          },
          { label: 'X', href: 'https://x.com/crystal_dsgn', external: true },
          {
            label: '报告 bug',
            href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
            external: true,
          },
        ],
      },
      {
        title: '法律',
        links: [
          { label: '服务条款', href: '/terms' },
          { label: '隐私政策', href: '/privacy' },
        ],
      },
    ],
  },
  blog: {
    navigationLabel: '我们的博客',
    navigationNew: '最新',
    heading: '博客。',
    lead: '来自 Crystal 团队的手记：产品如何运作，我们发布了什么，以及为什么。',
    metadataTitle: '博客 - Crystal',
    metadataDescription:
      'Crystal 团队的产品手记、版本发布与设计思考。Crystal 是一款内置 AI 智能体的设计工具。',
    empty: '还没有发布任何文章。第一批文章正在路上。',
    allPosts: '全部文章',
    rss: 'RSS',
    draft: '草稿',
  },
  docs: {
    title: '文档',
    heading: '文档。',
    lead: 'Crystal 如何运作：画布、智能体和你的文件。',
    metadataTitle: '文档 - Crystal',
    metadataDescription:
      '学习使用 Crystal，一款内置 AI 智能体的设计工具：画框与自动布局、组件、令牌、内置智能体、通过 MCP 接入你自己的智能体，以及文件管理。',
    sidebarLabel: '文档页面',
    breadcrumbLabel: '面包屑导航',
    pagerLabel: '更多文档',
    tocLabel: '本页内容',
    searchLabel: '搜索文档',
    searchPlaceholder: '搜索文档…',
    searchEmpty: '没有匹配的页面。试试少用几个词。',
    startHere: '从这里开始',
    previous: '上一页',
    next: '下一页',
    callouts: { note: '注意', tip: '提示', warning: '留意' },
    copyPage: {
      copy: '复制页面',
      copied: '已复制',
      failed: '复制失败',
      menuLabel: '更多使用方式',
      viewMarkdown: '以 Markdown 查看',
      openInClaude: '在 Claude 中打开',
      openInChatGpt: '在 ChatGPT 中打开',
      prompt: '请阅读 {url}，我想就其中的内容提问。',
    },
  },
  docPages: {
    editor: {
      title: '画布',
      description: '在编辑器中绘制、布局，并搭建设计系统。',
      pages: {
        'frames-and-auto-layout': {
          title: '画框与自动布局',
          menuLabel: '画框与自动布局',
          description: '用画框组织图层，让自动布局决定它们的尺寸和间距。',
        },
        vectors: {
          title: '矢量',
          menuLabel: '矢量编辑',
          description: '绘制和编辑路径，组合形状。',
        },
        components: {
          title: '组件',
          description: '把设计变成组件，以实例的形式反复使用。',
        },
        programs: {
          title: '程序',
          menuLabel: '程序与着色器',
          description: '智能体为你编写的着色器填充和效果，附带可调节的旋钮。',
        },
        'design-tokens': {
          title: '设计令牌',
          description: '把颜色、尺寸和字体做成令牌，并支持浅色、深色等主题。',
        },
      },
    },
    agents: {
      title: '与智能体协作',
      description: '用内置智能体设计，或接入你自己的智能体。',
      pages: {
        'built-in-agent': {
          title: '内置智能体',
          description: '描述一个界面，智能体就在你的画布上用真实图层搭出来。',
        },
        'connect-your-agent': {
          title: '接入你自己的智能体',
          menuLabel: '自带智能体',
          description:
            '让 Claude Code、Codex、Cursor 或任何 MCP 客户端编辑画布。',
        },
        'crystal-format': {
          title: '.crystal 格式',
          description: '智能体读写设计所用的文本格式。',
        },
      },
    },
    files: {
      title: '文件与导出',
      description: '保存、导入和导出你的作品。',
      pages: {
        'files-and-pages': {
          title: '文件与页面',
          menuLabel: '文件与页面',
          description: 'Crystal 文件如何组织它的页面和画布。',
        },
        import: {
          title: '导入',
          menuLabel: '从 Figma 和网页导入',
          description: '从 Figma、Paper、.crystal 文件或网页带入设计。',
        },
        export: {
          title: '导出',
          description: '把设计导出为图片、PDF、视频或 .crystal 文件。',
        },
        'mac-app': {
          title: 'Mac 应用',
          description: '在 Mac 上使用 Crystal，文件保存在你自己的磁盘上。',
        },
      },
    },
  },
  blogPosts: {
    'introducing-crystal': {
      title: 'Crystal 来了',
      description:
        '一款内置 AI 智能体的设计工具：在同一块画布上，你和智能体编辑同样的图层。',
      author: 'Crystal 团队',
    },
  },
  macDownload: {
    appleSilicon: 'Apple Silicon',
    intel: 'Intel',
    downloadFor: '下载 {chip} 版',
    otherVersion: '其他版本',
    chooseVersion: '选择你的 Mac 版本',
    chipHint: '要查看芯片类型，请选择苹果菜单 → 关于本机。',
    unsupported: '仅支持 macOS',
    unavailable: 'Mac 安装包暂时无法获取。',
    tryAgain: '重试',
  },
  invite: {
    metadataTitle: 'Crystal 邀请',
    label: '你的邀请',
    title: '邀请你体验 Crystal。',
    description: '输入邮箱以获取访问权限，并接收 Mac 版下载链接。',
    formLabel: '获取 Crystal 访问权限',
    emailLabel: '邮箱地址',
    submit: '获取访问权限',
    submitting: '正在获取…',
    loadingTitle: 'Crystal 邀请',
    loading: '正在打开你的邀请…',
    unavailableTitle: '此邀请不可用。',
    unavailable: '请向组织者索取新的邀请。',
    failedTitle: '无法打开你的邀请。',
    retry: '请稍后重试。',
    submitFailed: '我们无法提交你的请求。',
    invalidEmail: '请输入有效的邮箱地址。',
    tryAgain: '重试',
    confirmation: '请查收邮件',
  },
  common: {
    home: 'Crystal 首页',
    footerLabel: '页脚',
    legalLabel: '法律信息',
    terms: '条款',
    privacy: '隐私',
    goBack: '返回',
    language: '语言',
    notFoundTitle: '页面未找到。',
    notFoundLead: '你要找的页面不在这里。',
    notFoundAction: '返回 Crystal',
  },
} as const;
