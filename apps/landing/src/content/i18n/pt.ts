import type { Copy } from './copy-type';

export const pt: Copy = {
  brandName: 'Crystal',
  metadataTitle: 'Crystal: ferramenta de design com IA para Mac',
  metadataDescription:
    'Crystal é uma ferramenta de design gratuita e open source com um agente de IA integrado. Crie interfaces com Claude ou ChatGPT. Baixe para Mac.',
  navigationLabel: 'Navegação principal',
  menuLabel: 'Menu',
  navigationAction: 'Baixar',
  sourceAction: 'GitHub',
  sourceHref: 'https://github.com/crystal-inc/crystal',
  xHandle: '@crystal_dsgn',
  xHref: 'https://x.com/crystal_dsgn',
  skipLink: 'Pular para o conteúdo',
  navigation: {
    product: {
      label: 'Produto',
      footer: [
        { label: 'Toda a documentação', href: '/docs' },
        { label: 'Baixar para Mac', href: '/download' },
      ],
    },
    menus: [
      {
        label: 'Recursos',
        links: [
          { label: 'Documentação', href: '/docs' },
          { label: 'Blog', href: '/blog' },
          { label: 'GitHub', href: 'https://github.com/crystal-inc/crystal' },
        ],
      },
    ],
    links: [
      { label: 'Preços', href: '/pricing' },
      { label: 'Contato', href: '/contact' },
    ],
  },
  framer: {
    hero: {
      title: 'Uma ferramenta de design\ncom agentes integrados.',
      description:
        'Itere rápido com seus agentes sem perder o controle.\nEles trabalham em camadas, frames e componentes reais, então cada mudança continua editável por você.',
      primaryAction: 'Baixar para Mac',
      secondaryAction: 'Fale com o time',
      contactHref: '/contact',
      editorAlt:
        'O editor do Crystal: um agente desenvolve uma identidade de marca no canvas, dos moodboards a uma landing page e suas aplicações',
    },
  },
  agentSection: {
    title: 'Crie com um agente.',
    lead: 'Descreva uma tela e ele a monta no seu canvas, em camadas reais.',
    window: {
      alt: 'Um agente do Crystal monta uma página de preços para a Lumen no canvas enquanto relata as mudanças no chat',
    },
    terminal: {
      alt: 'Claude Code em um terminal, montando a mesma página no Crystal via MCP',
    },
    modes: {
      label: 'Onde o agente trabalha',
      chat: 'Criar no chat',
      mcp: 'MCP',
    },
  },
  directions: {
    title: 'Teste todas as direções.',
    lead: 'Peça um estilo e receba uma dúzia. Fique com o que funciona.',
    keysLabel: 'Um botão em vários estilos',
    button: 'Comece grátis',
    variants: [
      { id: 'pill', name: 'Pílula' },
      { id: 'ghost', name: 'Ghost' },
      { id: 'cobalt', name: 'Cobalto' },
      { id: 'shader', name: 'Shader' },
      { id: 'arrow', name: 'Seta' },
      { id: 'focus', name: 'Foco' },
      { id: 'large', name: 'Grande' },
      { id: 'soft', name: 'Suave' },
      { id: 'mark', name: 'Marca' },
      { id: 'outline', name: 'Contorno' },
    ],
    generated: [
      { id: 'square', name: 'Quadrado' },
      { id: 'link', name: 'Link' },
      { id: 'badge', name: 'Selo' },
      { id: 'gradient', name: 'Gradiente' },
      { id: 'raised', name: 'Elevado' },
      { id: 'mono', name: 'Mono' },
      { id: 'split', name: 'Dividido' },
      { id: 'dashed', name: 'Tracejado' },
    ],
  },
  effects: {
    title: 'Um canvas sem limites.',
    lead: 'Seu agente escreve programas de GPU direto no renderizador nativo do Crystal.',
    panelsLabel: 'Efeitos de GPU',
    items: [
      {
        id: 'light',
        name: 'Preenchimentos',
        description:
          'Luz, granulado e cor que nenhum painel de preenchimento cria.',
      },
      {
        id: 'flow',
        name: 'Movimento',
        description: 'Efeitos que se movem, quadro a quadro, direto no canvas.',
      },
      {
        id: 'lens',
        name: 'Interação',
        description:
          'Superfícies que respondem ao ponteiro. Passe o seu por cima.',
      },
    ],
  },
  toolkit: {
    title: 'Tudo o que você espera de uma ferramenta de design.',
    lead: 'Componentes, tokens e auto layout. Com um agente ao seu lado.',
    agentAlt:
      'O editor do Crystal: uma página de preços da Lumen construída frame a frame, com suas camadas listadas conforme chegam e depois um card de plano selecionado com as propriedades do componente',
    rows: [
      {
        id: 'agent',
        capability: 'Um agente que edita camadas, frames e componentes reais',
        detail: 'Tudo o que ele cria continua seu para editar à mão.',
      },
      {
        id: 'mcp',
        capability: 'MCP grátis e ilimitado para seus próprios agentes',
        detail:
          'Conecte Claude Code, Cursor ou seu próprio agente ao mesmo canvas.',
      },
      {
        id: 'plan',
        capability: 'Usa o plano do Claude ou ChatGPT que você já tem',
        detail: 'Sem créditos para comprar e sem uma segunda conta.',
      },
      {
        id: 'components',
        capability: 'Componentes, variantes e tokens',
        detail: 'Mude o componente principal e todas as instâncias acompanham.',
      },
      {
        id: 'layout',
        capability: 'Auto layout, constraints e grids de colunas',
        detail: 'Os frames se redimensionam do jeito que você espera.',
      },
      {
        id: 'themes',
        capability: 'Temas claro e escuro a partir de um só conjunto de tokens',
        detail: 'As cores ficam vinculadas aos tokens, nunca copiadas à mão.',
      },
    ],
  },
  faq: {
    title: 'Perguntas, respondidas.',
    lead: 'O que designers perguntam antes de mudar.',
    items: [
      {
        question: 'O que é o Crystal?',
        answer:
          'Uma ferramenta de design de interfaces, criada do zero para trabalhar com agentes de IA. Você e o agente trabalham no mesmo canvas, nas mesmas camadas, frames e componentes, então tudo o que ele cria continua editável por você.',
      },
      {
        question: 'Qual a diferença entre o Crystal e o Figma?',
        answer:
          'Vai parecer familiar: componentes, variantes, tokens, auto layout e constraints funcionam como você espera. A diferença é que o Crystal foi feito desde o início para um agente trabalhar nele, e seu renderizador nativo permite que o agente escreva programas de GPU para efeitos que um editor comum não consegue desenhar.',
      },
      {
        question: 'Preciso saber programar?',
        answer:
          'Não. Você descreve o que quer e o agente monta em camadas reais. Depois você refina à mão, como faria em qualquer ferramenta de design.',
      },
      {
        question: 'Qual IA o agente usa?',
        answer:
          'O plano do Claude ou ChatGPT que você já tem, sem créditos para comprar e sem uma segunda conta. Você também pode conectar Claude Code, Cursor ou seu próprio agente pelo servidor MCP do Crystal, grátis e ilimitado.',
      },
      {
        question: 'O que são efeitos de GPU?',
        answer:
          'Pequenos programas que o agente escreve para um preenchimento ou efeito e que rodam no renderizador do Crystal: luz, granulado, movimento, superfícies que reagem ao ponteiro. Cada valor que eles expõem vira um controle que você ajusta no painel de propriedades.',
      },
      {
        question: 'Posso trazer meus arquivos do Figma?',
        answer: 'Sim. O Crystal importa arquivos do Figma.',
      },
      {
        question: 'Onde ficam meus arquivos?',
        answer:
          'No seu Mac. O Crystal é um app local: seus arquivos ficam em uma biblioteca no seu disco e abrem sem conexão. Nada de um arquivo é enviado aos servidores do Crystal; seu provedor de IA recebe apenas o que o agente envia a ele.',
      },
      {
        question: 'É grátis?',
        answer:
          'Sim. Todos os recursos são grátis, sem licenças por usuário e sem planos, e o código está no GitHub sob a GNU AGPL v3. O Crystal roda em qualquer Mac, Apple Silicon ou Intel; uma versão para Windows está a caminho.',
      },
    ],
  },
  download: {
    metadataTitle: 'Baixar o Crystal',
    metadataDescription:
      'Baixe a versão estável mais recente do Crystal para Mac com Apple Silicon ou Intel.',
    heading: 'Baixe o Crystal.',
    headingLead: 'Feito para o seu Mac.',
    lead: 'Grátis e open source, para Apple Silicon e Intel.',
    version: 'Versão',
    feedback: 'Encontrou um bug?',
    feedbackAction: 'Conte pra gente',
  },
  downloadSection: {
    title: 'Comece a criar hoje.',
    lead: 'O beta é grátis em qualquer Mac, Apple Silicon ou Intel.',
    action: 'Baixar o beta',
    windowsNote: 'Usa Windows ou Linux? Calma, estamos trabalhando nisso.',
  },
  contact: {
    metadataTitle: 'Contato - Crystal',
    metadataDescription:
      'Fale com o time do Crystal: escreva para hello@crystal.design, peça ajuda em support@crystal.design ou relate um bug no GitHub.',
    heading: 'Contato.',
    headingLead: 'Fale com o time.',
    message: {
      label: 'Escreva para o time do Crystal',
      window: 'Nova mensagem',
      to: 'hello@crystal.design',
      subjectLabel: 'Assunto',
      subject: 'Olá de um designer',
      bodyLabel: 'Mensagem',
      bodyPlaceholder:
        'Conte o que você projeta, o que gostaria que o Crystal fizesse ou como seu time poderia usá-lo.',
      send: 'Enviar',
      sendNote: 'Abre no seu app de e-mail',
    },
    channelsLabel: 'Outras formas de falar com a gente',
    xLabel: 'Fale com a gente no X',
    support: {
      label: 'Problemas com o app?',
      address: 'support@crystal.design',
    },
    bug: {
      label: 'Encontrou um bug?',
      action: 'Relate no GitHub',
      href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
    },
  },
  pricing: {
    metadataTitle: 'Preços - Crystal',
    metadataDescription:
      'O Crystal é grátis e open source: sem licenças por usuário, sem planos, sem créditos. O agente usa o plano de IA que você já tem, e o código está no GitHub sob a GNU AGPL v3.',
    heading: 'Preços.',
    headingLead: 'Use de graça.',
    question: 'Preço?',
    title: 'Você pode usar o Crystal de graça,\ne ele é open source.',
    lead: 'Sem licenças, sem planos, sem créditos. Baixe, leia o código, faça do seu jeito.',
    sourceAction: 'Veja no GitHub',
    downloadAction: 'Baixar para Mac',
  },
  footer: {
    copyright: 'Crystal',
    columns: [
      {
        title: 'Produto',
        links: [
          { label: 'Download', href: '/download' },
          { label: 'Preços', href: '/pricing' },
        ],
      },
      {
        title: 'Recursos',
        links: [
          { label: 'Documentação', href: '/docs' },
          { label: 'Blog', href: '/blog' },
          { label: 'Contato', href: '/contact' },
        ],
      },
      {
        title: 'Comunidade',
        links: [
          {
            label: 'GitHub',
            href: 'https://github.com/crystal-inc/crystal',
            external: true,
          },
          { label: 'X', href: 'https://x.com/crystal_dsgn', external: true },
          {
            label: 'Relatar um bug',
            href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
            external: true,
          },
        ],
      },
      {
        title: 'Legal',
        links: [
          { label: 'Termos de serviço', href: '/terms' },
          { label: 'Política de privacidade', href: '/privacy' },
        ],
      },
    ],
  },
  blog: {
    navigationLabel: 'Nosso blog',
    navigationNew: 'Novo',
    heading: 'Blog.',
    lead: 'Notas de quem constrói o Crystal: como o produto funciona, o que lançamos e por quê.',
    metadataTitle: 'Blog - Crystal',
    metadataDescription:
      'Notas de produto, lançamentos e reflexões de design do time que constrói o Crystal, a ferramenta de design com um agente de IA integrado.',
    empty: 'Nada publicado ainda. Os primeiros posts estão a caminho.',
    allPosts: 'Todos os posts',
    rss: 'RSS',
    draft: 'Rascunho',
  },
  docs: {
    title: 'Documentação',
    heading: 'Documentação.',
    lead: 'Como o Crystal funciona: o canvas, o agente e seus arquivos.',
    metadataTitle: 'Documentação - Crystal',
    metadataDescription:
      'Aprenda a usar o Crystal, a ferramenta de design com um agente de IA integrado: frames e auto layout, componentes, tokens, o agente integrado, como conectar o seu via MCP e seus arquivos.',
    sidebarLabel: 'Páginas da documentação',
    breadcrumbLabel: 'Trilha de navegação',
    pagerLabel: 'Mais documentação',
    tocLabel: 'Nesta página',
    searchLabel: 'Buscar na documentação',
    searchPlaceholder: 'Buscar na documentação…',
    searchEmpty: 'Nenhuma página encontrada. Tente menos palavras.',
    startHere: 'Comece aqui',
    previous: 'Anterior',
    next: 'Próxima',
    callouts: { note: 'Nota', tip: 'Dica', warning: 'Atenção' },
  },
  docPages: {
    editor: {
      title: 'O canvas',
      description: 'Desenhe, organize e monte um design system no editor.',
      pages: {
        'frames-and-auto-layout': {
          title: 'Frames e auto layout',
          menuLabel: 'Frames e auto layout',
          description:
            'Agrupe camadas em frames e deixe o auto layout cuidar de tamanho e espaçamento.',
        },
        vectors: {
          title: 'Vetores',
          menuLabel: 'Edição de vetores',
          description: 'Desenhe e edite caminhos, e combine formas.',
        },
        components: {
          title: 'Componentes',
          description:
            'Transforme um design em componente e reutilize-o como instâncias.',
        },
        programs: {
          title: 'Programas',
          menuLabel: 'Programas e shaders',
          description:
            'Preenchimentos e efeitos em shader que um agente escreve para você, com controles para ajustar.',
        },
        'design-tokens': {
          title: 'Design tokens',
          description:
            'Cores, tamanhos e tipografia como tokens, com temas claro, escuro e outros.',
        },
      },
    },
    agents: {
      title: 'Trabalhando com agentes',
      description: 'Crie com o agente integrado ou conecte o seu.',
      pages: {
        'built-in-agent': {
          title: 'O agente integrado',
          description:
            'Descreva uma tela e o agente a monta no seu canvas, em camadas reais.',
        },
        'connect-your-agent': {
          title: 'Conecte seu próprio agente',
          menuLabel: 'Traga seu agente',
          description:
            'Deixe Claude Code, Codex, Cursor ou qualquer cliente MCP editar o canvas.',
        },
        'crystal-format': {
          title: 'O formato .crystal',
          description:
            'O formato de texto em que os agentes leem e escrevem um design.',
        },
      },
    },
    files: {
      title: 'Arquivos e exportação',
      description: 'Guarde, traga e envie seu trabalho.',
      pages: {
        'files-and-pages': {
          title: 'Arquivos e páginas',
          menuLabel: 'Arquivos e páginas',
          description:
            'Como um arquivo do Crystal guarda suas páginas e canvases.',
        },
        import: {
          title: 'Importação',
          menuLabel: 'Importar do Figma e da web',
          description:
            'Comece um arquivo a partir do Figma, de um arquivo .crystal ou de uma página web.',
        },
        export: {
          title: 'Exportação',
          description:
            'Envie um design como imagens, PDF, vídeo ou arquivo .crystal.',
        },
        'mac-app': {
          title: 'O app para Mac',
          description: 'O Crystal no seu Mac, com seus arquivos no seu disco.',
        },
      },
    },
  },
  blogPosts: {
    'introducing-crystal': {
      title: 'Apresentando o Crystal',
      description:
        'Uma ferramenta de design com um agente de IA integrado: um canvas onde você e o agente editam as mesmas camadas.',
      author: 'Time do Crystal',
    },
  },
  macDownload: {
    appleSilicon: 'Apple Silicon',
    intel: 'Intel',
    downloadFor: 'Baixar para {chip}',
    otherVersion: 'Outra versão',
    chooseVersion: 'Escolha a versão do seu Mac',
    chipHint: 'Para ver seu chip, escolha menu Apple → Sobre Este Mac.',
    unsupported: 'Só o macOS é compatível',
    unavailable:
      'Os instaladores para Mac estão temporariamente indisponíveis.',
    tryAgain: 'Tentar de novo',
  },
  waitlist: {
    metadataTitle: 'Entre na lista de espera — Crystal',
    metadataDescription:
      'Entre na lista de espera do Crystal, um canvas de design com IA integrada. Deixe seu e-mail e avisaremos quando seu convite estiver pronto.',
    label: 'Acesso antecipado',
    visual: ['Abra espaço para', 'sua próxima ideia.'],
    title: 'Entre na lista de espera.',
    description: 'Deixe seu e-mail e receba um convite para testar o Crystal.',
    formLabel: 'Entrar na lista de espera',
    emailLabel: 'Endereço de e-mail',
    newsletter: 'Quero receber novidades do produto',
    optional: '(opcional)',
    submit: 'Entrar na lista',
    submitting: 'Entrando…',
    privacyBefore: 'Leia nossa',
    privacyLink: 'política de privacidade',
    privacyAfter: '.',
    successTitle: 'Você está na lista.',
    successDescription:
      'Vamos te avisar por e-mail quando seu convite estiver pronto.',
    successAction: 'Voltar ao Crystal',
    error: 'Algo deu errado. Tente de novo.',
  },
  invite: {
    metadataTitle: 'Convite do Crystal',
    label: 'Seu convite',
    title: 'Você foi convidado para o Crystal.',
    description:
      'Informe seu e-mail para ter acesso e receber o link de download para Mac.',
    formLabel: 'Acessar o Crystal',
    emailLabel: 'Endereço de e-mail',
    submit: 'Ter acesso',
    submitting: 'Liberando acesso…',
    loadingTitle: 'Convite do Crystal',
    loading: 'Abrindo seu convite…',
    unavailableTitle: 'Este convite não está disponível.',
    unavailable: 'Peça um novo convite a quem organizou.',
    failedTitle: 'Não foi possível abrir seu convite.',
    retry: 'Tente de novo em instantes.',
    submitFailed: 'Não foi possível enviar seu pedido.',
    invalidEmail: 'Informe um e-mail válido.',
    tryAgain: 'Tentar de novo',
    confirmation: 'Confira seu e-mail',
  },
  common: {
    home: 'Página inicial do Crystal',
    footerLabel: 'Rodapé',
    legalLabel: 'Legal',
    terms: 'Termos',
    privacy: 'Privacidade',
    goBack: 'Voltar',
    language: 'Idioma',
    notFoundTitle: 'Página não encontrada.',
    notFoundLead: 'A página que você procura não está aqui.',
    notFoundAction: 'Voltar ao Crystal',
  },
} as const;
