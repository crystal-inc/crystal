import type { Copy } from './copy-type';

export const es: Copy = {
  brandName: 'Crystal',
  metadataTitle: 'Crystal: herramienta de diseño con IA para Mac',
  metadataDescription:
    'Crystal es una herramienta de diseño gratuita y de código abierto con un agente de IA integrado. Diseña interfaces con Claude o ChatGPT. Descárgala para Mac.',
  navigationLabel: 'Navegación principal',
  menuLabel: 'Menú',
  navigationAction: 'Descargar',
  sourceAction: 'GitHub',
  sourceHref: 'https://github.com/crystal-inc/crystal',
  xHandle: '@crystal_dsgn',
  xHref: 'https://x.com/crystal_dsgn',
  skipLink: 'Saltar al contenido',
  navigation: {
    product: {
      label: 'Producto',
      footer: [
        { label: 'Toda la documentación', href: '/docs' },
        { label: 'Descargar para Mac', href: '/download' },
      ],
    },
    menus: [
      {
        label: 'Recursos',
        links: [
          { label: 'Documentación', href: '/docs' },
          { label: 'Blog', href: '/blog' },
          { label: 'GitHub', href: 'https://github.com/crystal-inc/crystal' },
        ],
      },
    ],
    links: [
      { label: 'Precios', href: '/pricing' },
      { label: 'Contacto', href: '/contact' },
    ],
  },
  framer: {
    hero: {
      title: 'Una herramienta de diseño\ncon agentes integrados.',
      description:
        'Itera rápido con tus agentes sin perder el control.\nTrabajan en capas, frames y componentes reales, así que cada cambio queda en tus manos para editarlo.',
      primaryAction: 'Descargar para Mac',
      secondaryAction: 'Habla con el equipo',
      contactHref: '/contact',
      editorAlt:
        'El editor de Crystal: un agente desarrolla una identidad de marca en el lienzo, desde los moodboards hasta una landing page y sus aplicaciones',
    },
  },
  agentSection: {
    title: 'Diseña con un agente.',
    lead: 'Describe una pantalla y la construye en tu lienzo, con capas reales.',
    window: {
      alt: 'Un agente de Crystal construye una página de precios para Lumen en el lienzo mientras explica sus cambios en el chat',
    },
    terminal: {
      alt: 'Claude Code en una terminal, construyendo la misma página en Crystal mediante MCP',
    },
    modes: {
      label: 'Dónde trabaja el agente',
      chat: 'Crear en el chat',
      mcp: 'MCP',
    },
  },
  directions: {
    title: 'Prueba todas las direcciones.',
    lead: 'Pide un estilo y recibe una docena. Quédate con el que funcione.',
    keysLabel: 'Un botón en muchos estilos',
    button: 'Empieza gratis',
    variants: [
      { id: 'pill', name: 'Píldora' },
      { id: 'ghost', name: 'Fantasma' },
      { id: 'cobalt', name: 'Cobalto' },
      { id: 'shader', name: 'Shader' },
      { id: 'arrow', name: 'Flecha' },
      { id: 'focus', name: 'Foco' },
      { id: 'large', name: 'Grande' },
      { id: 'soft', name: 'Suave' },
      { id: 'mark', name: 'Marca' },
      { id: 'outline', name: 'Contorno' },
    ],
    generated: [
      { id: 'square', name: 'Cuadrado' },
      { id: 'link', name: 'Enlace' },
      { id: 'badge', name: 'Insignia' },
      { id: 'gradient', name: 'Degradado' },
      { id: 'raised', name: 'Elevado' },
      { id: 'mono', name: 'Mono' },
      { id: 'split', name: 'Dividido' },
      { id: 'dashed', name: 'Discontinuo' },
    ],
  },
  effects: {
    title: 'Un lienzo sin límites.',
    lead: 'Tu agente escribe programas de GPU directamente en el renderizador nativo de Crystal.',
    panelsLabel: 'Efectos de GPU',
    items: [
      {
        id: 'light',
        name: 'Rellenos',
        description: 'Luz, grano y color que ningún panel de relleno consigue.',
      },
      {
        id: 'flow',
        name: 'Movimiento',
        description:
          'Efectos que se mueven, fotograma a fotograma, en el lienzo.',
      },
      {
        id: 'lens',
        name: 'Interacción',
        description:
          'Superficies que responden al puntero. Pasa el tuyo por encima.',
      },
    ],
  },
  toolkit: {
    title: 'Todo lo que esperas de una herramienta de diseño.',
    lead: 'Componentes, tokens y auto layout. Con un agente a tu lado.',
    agentAlt:
      'El editor de Crystal: una página de precios para Lumen construida marco a marco, con sus capas listadas a medida que llegan y luego una tarjeta de plan seleccionada con las propiedades de su componente',
    rows: [
      {
        id: 'agent',
        capability: 'Un agente que edita capas, frames y componentes reales',
        detail: 'Lo que crea sigue siendo tuyo para editar a mano.',
      },
      {
        id: 'mcp',
        capability: 'MCP gratis e ilimitado para tus propios agentes',
        detail:
          'Conecta Claude Code, Cursor o tu propio agente al mismo lienzo.',
      },
      {
        id: 'plan',
        capability: 'Funciona con el plan de Claude o ChatGPT que ya tienes',
        detail: 'Sin créditos que comprar ni una segunda factura.',
      },
      {
        id: 'components',
        capability: 'Componentes, variantes y tokens',
        detail:
          'Cambia el componente principal y todas sus instancias lo siguen.',
      },
      {
        id: 'layout',
        capability: 'Auto layout, restricciones y cuadrículas de columnas',
        detail: 'Los frames se redimensionan como esperas.',
      },
      {
        id: 'themes',
        capability: 'Temas claro y oscuro con un solo conjunto de tokens',
        detail:
          'Los colores siguen vinculados a sus tokens, nunca copiados a mano.',
      },
    ],
  },
  faq: {
    title: 'Preguntas, respondidas.',
    lead: 'Lo que preguntan los diseñadores antes de cambiarse.',
    items: [
      {
        question: '¿Qué es Crystal?',
        answer:
          'Una herramienta de diseño de interfaces creada desde cero para trabajar con agentes de IA. Compartes con el agente el mismo lienzo, las mismas capas, frames y componentes, así que todo lo que crea sigue siendo tuyo para editarlo.',
      },
      {
        question: '¿En qué se diferencia Crystal de Figma?',
        answer:
          'Te resultará familiar: componentes, variantes, tokens, auto layout y restricciones funcionan como esperas. La diferencia es que Crystal se diseñó desde el principio para que trabaje un agente, y su renderizador nativo le permite escribir programas de GPU para efectos que un editor corriente no puede dibujar.',
      },
      {
        question: '¿Necesito saber programar?',
        answer:
          'No. Describes lo que quieres y el agente lo construye con capas reales. Luego lo pules a mano, como en cualquier herramienta de diseño.',
      },
      {
        question: '¿Con qué IA funciona el agente?',
        answer:
          'Con el plan de Claude o ChatGPT que ya tienes, sin créditos que comprar ni una segunda factura. También puedes conectar Claude Code, Cursor o tu propio agente mediante el servidor MCP de Crystal, gratis e ilimitado.',
      },
      {
        question: '¿Qué son los efectos de GPU?',
        answer:
          'Pequeños programas que el agente escribe para un relleno o un efecto y que se ejecutan en el renderizador de Crystal: luz, grano, movimiento, superficies que reaccionan al puntero. Cada valor que exponen es un control que puedes ajustar en el panel de propiedades.',
      },
      {
        question: '¿Puedo traer mis archivos de Figma?',
        answer: 'Sí. Crystal importa archivos de Figma.',
      },
      {
        question: '¿Dónde se guardan mis archivos?',
        answer:
          'En tu Mac. Crystal es una app local: tus archivos viven en una biblioteca en tu disco y se abren sin conexión. Nada de un archivo se envía a los servidores de Crystal; tu proveedor de IA recibe solo lo que le envía el agente.',
      },
      {
        question: '¿Es gratis?',
        answer:
          'Sí. Todas las funciones son gratis, sin licencias por usuario ni planes, y el código fuente está en GitHub bajo la GNU AGPL v3. Crystal funciona en cualquier Mac, Apple Silicon o Intel; estamos preparando una versión para Windows.',
      },
    ],
  },
  download: {
    metadataTitle: 'Descargar Crystal',
    metadataDescription:
      'Descarga la última versión estable de Crystal para Mac con Apple Silicon o Intel.',
    heading: 'Descarga Crystal.',
    headingLead: 'Hecho para tu Mac.',
    lead: 'Gratis y de código abierto, para Apple Silicon e Intel.',
    version: 'Versión',
    feedback: '¿Has encontrado un error?',
    feedbackAction: 'Cuéntanoslo',
  },
  downloadSection: {
    title: 'Empieza a diseñar hoy.',
    lead: 'La beta es gratis en cualquier Mac, Apple Silicon o Intel.',
    action: 'Descargar beta',
    windowsNote: '¿Usas Windows o Linux? Tranquilo, estamos en ello.',
  },
  contact: {
    metadataTitle: 'Contacto - Crystal',
    metadataDescription:
      'Habla con el equipo de Crystal: escribe a hello@crystal.design, pide ayuda en support@crystal.design o informa de un error en GitHub.',
    heading: 'Contacto.',
    headingLead: 'Habla con el equipo.',
    message: {
      label: 'Escribe al equipo de Crystal',
      window: 'Nuevo mensaje',
      to: 'hello@crystal.design',
      subjectLabel: 'Asunto',
      subject: 'Hola desde un diseñador',
      bodyLabel: 'Mensaje',
      bodyPlaceholder:
        'Cuéntanos qué diseñas, qué te gustaría que hiciera Crystal o cómo podría usarlo tu equipo.',
      send: 'Enviar',
      sendNote: 'Se abre en tu app de correo',
    },
    channelsLabel: 'Otras formas de escribirnos',
    xLabel: 'Escríbenos en X',
    support: {
      label: '¿Problemas con la app?',
      address: 'support@crystal.design',
    },
    bug: {
      label: '¿Has encontrado un error?',
      action: 'Infórmalo en GitHub',
      href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
    },
  },
  pricing: {
    metadataTitle: 'Precios - Crystal',
    metadataDescription:
      'Crystal es gratis y de código abierto: sin licencias por usuario, sin planes, sin créditos. El agente funciona con el plan de IA que ya tienes y el código está en GitHub bajo la GNU AGPL v3.',
    heading: 'Precios.',
    headingLead: 'Úsalo gratis.',
    question: '¿Precio?',
    title: 'Puedes usar Crystal gratis,\ny es de código abierto.',
    lead: 'Sin licencias, sin planes, sin créditos. Descárgalo, lee el código, hazlo tuyo.',
    sourceAction: 'Échale un vistazo en GitHub',
    downloadAction: 'Descargar para Mac',
  },
  footer: {
    copyright: 'Crystal',
    columns: [
      {
        title: 'Producto',
        links: [
          { label: 'Descargar', href: '/download' },
          { label: 'Precios', href: '/pricing' },
        ],
      },
      {
        title: 'Recursos',
        links: [
          { label: 'Documentación', href: '/docs' },
          { label: 'Blog', href: '/blog' },
          { label: 'Contacto', href: '/contact' },
        ],
      },
      {
        title: 'Comunidad',
        links: [
          {
            label: 'GitHub',
            href: 'https://github.com/crystal-inc/crystal',
            external: true,
          },
          { label: 'X', href: 'https://x.com/crystal_dsgn', external: true },
          {
            label: 'Informar de un error',
            href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
            external: true,
          },
        ],
      },
      {
        title: 'Legal',
        links: [
          { label: 'Términos del servicio', href: '/terms' },
          { label: 'Política de privacidad', href: '/privacy' },
        ],
      },
    ],
  },
  blog: {
    navigationLabel: 'Nuestro blog',
    navigationNew: 'Nuevo',
    heading: 'Blog.',
    lead: 'Notas del equipo que construye Crystal: cómo funciona el producto, qué lanzamos y por qué.',
    metadataTitle: 'Blog - Crystal',
    metadataDescription:
      'Notas de producto, lanzamientos e ideas de diseño del equipo que construye Crystal, la herramienta de diseño con un agente de IA integrado.',
    empty: 'Aún no hay nada publicado. Las primeras entradas están en camino.',
    allPosts: 'Todas las entradas',
    rss: 'RSS',
    draft: 'Borrador',
  },
  docs: {
    title: 'Documentación',
    heading: 'Documentación.',
    lead: 'Cómo funciona Crystal: el lienzo, el agente y tus archivos.',
    metadataTitle: 'Documentación - Crystal',
    metadataDescription:
      'Aprende a usar Crystal, la herramienta de diseño con un agente de IA integrado: frames y auto layout, componentes, tokens, el agente integrado, cómo conectar el tuyo por MCP y tus archivos.',
    sidebarLabel: 'Páginas de la documentación',
    breadcrumbLabel: 'Ruta de navegación',
    pagerLabel: 'Más documentación',
    tocLabel: 'En esta página',
    searchLabel: 'Buscar en la documentación',
    searchPlaceholder: 'Busca en la documentación…',
    searchEmpty: 'Ninguna página coincide. Prueba con menos palabras.',
    startHere: 'Empieza aquí',
    previous: 'Anterior',
    next: 'Siguiente',
    callouts: { note: 'Nota', tip: 'Consejo', warning: 'Atención' },
  },
  docPages: {
    editor: {
      title: 'El lienzo',
      description: 'Dibuja, maqueta y crea un sistema de diseño en el editor.',
      pages: {
        'frames-and-auto-layout': {
          title: 'Frames y auto layout',
          menuLabel: 'Frames y auto layout',
          description:
            'Agrupa capas en frames y deja que el auto layout las dimensione y espacie.',
        },
        vectors: {
          title: 'Vectores',
          menuLabel: 'Edición de vectores',
          description: 'Dibuja y edita trazados, y combina formas.',
        },
        components: {
          title: 'Componentes',
          description:
            'Convierte un diseño en un componente y reutilízalo como instancias.',
        },
        programs: {
          title: 'Programas',
          menuLabel: 'Programas y shaders',
          description:
            'Rellenos y efectos con shaders que un agente escribe por ti, con controles para ajustarlos.',
        },
        'design-tokens': {
          title: 'Tokens de diseño',
          description:
            'Colores, tamaños y tipografía como tokens, con temas claro, oscuro y más.',
        },
      },
    },
    agents: {
      title: 'Trabajar con agentes',
      description: 'Diseña con el agente integrado o conecta el tuyo.',
      pages: {
        'built-in-agent': {
          title: 'El agente integrado',
          description:
            'Describe una pantalla y el agente la construye en tu lienzo, con capas reales.',
        },
        'connect-your-agent': {
          title: 'Conecta tu propio agente',
          menuLabel: 'Trae tu propio agente',
          description:
            'Deja que Claude Code, Codex, Cursor o cualquier cliente MCP edite el lienzo.',
        },
        'crystal-format': {
          title: 'El formato .crystal',
          description:
            'El formato de texto en el que los agentes leen y escriben un diseño.',
        },
      },
    },
    files: {
      title: 'Archivos y exportación',
      description: 'Guarda, importa y exporta tu trabajo.',
      pages: {
        'files-and-pages': {
          title: 'Archivos y páginas',
          menuLabel: 'Archivos y páginas',
          description:
            'Cómo un archivo de Crystal organiza sus páginas y lienzos.',
        },
        import: {
          title: 'Importar',
          menuLabel: 'Importar desde Figma y la web',
          description:
            'Empieza un archivo desde Figma, un archivo .crystal o una página web.',
        },
        export: {
          title: 'Exportar',
          description:
            'Saca un diseño como imágenes, PDF, video o un archivo .crystal.',
        },
        'mac-app': {
          title: 'La app para Mac',
          description: 'Crystal en tu Mac, con tus archivos en tu disco.',
        },
      },
    },
  },
  blogPosts: {
    'introducing-crystal': {
      title: 'Presentamos Crystal',
      description:
        'Una herramienta de diseño con un agente de IA integrado: un lienzo donde el agente y tú editan las mismas capas.',
      author: 'Equipo de Crystal',
    },
  },
  macDownload: {
    appleSilicon: 'Apple Silicon',
    intel: 'Intel',
    downloadFor: 'Descargar para {chip}',
    otherVersion: 'Otra versión',
    chooseVersion: 'Elige la versión para tu Mac',
    chipHint: 'Para ver tu chip, elige menú Apple → Acerca de este Mac.',
    unsupported: 'Solo es compatible con macOS',
    unavailable:
      'Los instaladores para Mac no están disponibles temporalmente.',
    tryAgain: 'Reintentar',
  },
  waitlist: {
    metadataTitle: 'Únete a la lista de espera — Crystal',
    metadataDescription:
      'Únete a la lista de espera de Crystal, un lienzo de diseño con IA integrada. Déjanos tu email y te escribiremos cuando tu invitación esté lista.',
    label: 'Acceso anticipado',
    visual: ['Haz sitio para', 'tu próxima idea.'],
    title: 'Únete a la lista de espera.',
    description: 'Déjanos tu email y te invitaremos a probar Crystal.',
    formLabel: 'Únete a la lista de espera',
    emailLabel: 'Correo electrónico',
    newsletter: 'Quiero recibir novedades del producto',
    optional: '(opcional)',
    submit: 'Unirme a la lista',
    submitting: 'Uniéndote…',
    privacyBefore: 'Lee nuestra',
    privacyLink: 'política de privacidad',
    privacyAfter: '.',
    successTitle: 'Ya estás en la lista.',
    successDescription: 'Te escribiremos cuando tu invitación esté lista.',
    successAction: 'Volver a Crystal',
    error: 'Algo salió mal. Inténtalo de nuevo.',
  },
  invite: {
    metadataTitle: 'Invitación a Crystal',
    label: 'Tu invitación',
    title: 'Te han invitado a Crystal.',
    description:
      'Introduce tu email para obtener acceso y recibir el enlace de descarga para Mac.',
    formLabel: 'Obtén acceso a Crystal',
    emailLabel: 'Correo electrónico',
    submit: 'Obtener acceso',
    submitting: 'Obteniendo acceso…',
    loadingTitle: 'Invitación a Crystal',
    loading: 'Abriendo tu invitación…',
    unavailableTitle: 'Esta invitación no está disponible.',
    unavailable: 'Pide una nueva invitación a quien te la envió.',
    failedTitle: 'No se pudo abrir tu invitación.',
    retry: 'Inténtalo de nuevo en un momento.',
    submitFailed: 'No pudimos enviar tu solicitud.',
    invalidEmail: 'Introduce un email válido.',
    tryAgain: 'Reintentar',
    confirmation: 'Revisa tu correo',
  },
  common: {
    home: 'Inicio de Crystal',
    footerLabel: 'Pie de página',
    legalLabel: 'Legal',
    terms: 'Términos',
    privacy: 'Privacidad',
    goBack: 'Volver',
    language: 'Idioma',
    notFoundTitle: 'Página no encontrada.',
    notFoundLead: 'La página que buscas no está aquí.',
    notFoundAction: 'Volver a Crystal',
  },
} as const;
