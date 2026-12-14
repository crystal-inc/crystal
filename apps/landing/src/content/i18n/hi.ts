import type { Copy } from './copy-type';

export const hi: Copy = {
  brandName: 'Crystal',
  metadataTitle: 'Crystal: Mac के लिए AI डिज़ाइन टूल',
  metadataDescription:
    'Crystal एक मुफ़्त, ओपन-सोर्स डिज़ाइन टूल है जिसमें AI एजेंट पहले से मौजूद है। Claude या ChatGPT के साथ इंटरफ़ेस डिज़ाइन करें। Mac के लिए डाउनलोड करें।',
  navigationLabel: 'मुख्य नेविगेशन',
  menuLabel: 'मेन्यू',
  navigationAction: 'डाउनलोड',
  sourceAction: 'GitHub',
  sourceHref: 'https://github.com/crystal-inc/crystal',
  xHandle: '@crystal_dsgn',
  xHref: 'https://x.com/crystal_dsgn',
  skipLink: 'सीधे कंटेंट पर जाएँ',
  navigation: {
    product: {
      label: 'प्रोडक्ट',
      footer: [
        { label: 'सभी डॉक्स', href: '/docs' },
        { label: 'Mac के लिए डाउनलोड करें', href: '/download' },
      ],
    },
    menus: [
      {
        label: 'रिसोर्स',
        links: [
          { label: 'डॉक्स', href: '/docs' },
          { label: 'ब्लॉग', href: '/blog' },
          { label: 'GitHub', href: 'https://github.com/crystal-inc/crystal' },
        ],
      },
    ],
    links: [
      { label: 'कीमत', href: '/pricing' },
      { label: 'संपर्क करें', href: '/contact' },
    ],
  },
  framer: {
    hero: {
      title: 'डिज़ाइन टूल,\nजिसमें एजेंट पहले से हैं।',
      description:
        'अपने एजेंट्स के साथ तेज़ी से इटरेट करें, कंट्रोल आपके हाथ में रहता है।\nवे असली लेयर, फ़्रेम और कॉम्पोनेंट में काम करते हैं, इसलिए हर बदलाव आप एडिट कर सकते हैं।',
      primaryAction: 'Mac के लिए डाउनलोड करें',
      secondaryAction: 'टीम से बात करें',
      contactHref: '/contact',
      editorAlt:
        'Crystal एडिटर: एक एजेंट कैनवास पर ब्रांड आइडेंटिटी तैयार कर रहा है, मूडबोर्ड से लेकर लैंडिंग पेज और उसके इस्तेमाल तक',
    },
  },
  agentSection: {
    title: 'एजेंट के साथ डिज़ाइन करें।',
    lead: 'स्क्रीन के बारे में बताइए, एजेंट उसे आपके कैनवास पर असली लेयरों में बना देगा।',
    window: {
      alt: 'Crystal का एजेंट कैनवास पर Lumen के लिए प्राइसिंग पेज बना रहा है और चैट में अपने बदलाव बता रहा है',
    },
    terminal: {
      alt: 'टर्मिनल में Claude Code, MCP के ज़रिए Crystal में वही पेज बना रहा है',
    },
    modes: {
      label: 'एजेंट कहाँ काम करता है',
      chat: 'चैट में बनाएँ',
      mcp: 'MCP',
    },
  },
  directions: {
    title: 'हर दिशा आज़माएँ।',
    lead: 'एक स्टाइल माँगिए, दर्जन भर पाइए। जो जमे, वही रखिए।',
    keysLabel: 'एक बटन, कई स्टाइल',
    button: 'मुफ़्त शुरू करें',
    variants: [
      { id: 'pill', name: 'पिल' },
      { id: 'ghost', name: 'घोस्ट' },
      { id: 'cobalt', name: 'कोबाल्ट' },
      { id: 'shader', name: 'शेडर' },
      { id: 'arrow', name: 'तीर' },
      { id: 'focus', name: 'फ़ोकस' },
      { id: 'large', name: 'बड़ा' },
      { id: 'soft', name: 'सॉफ़्ट' },
      { id: 'mark', name: 'मार्क' },
      { id: 'outline', name: 'आउटलाइन' },
    ],
    generated: [
      { id: 'square', name: 'चौकोर' },
      { id: 'link', name: 'लिंक' },
      { id: 'badge', name: 'बैज' },
      { id: 'gradient', name: 'ग्रेडिएंट' },
      { id: 'raised', name: 'उभरा' },
      { id: 'mono', name: 'मोनो' },
      { id: 'split', name: 'स्प्लिट' },
      { id: 'dashed', name: 'डैश्ड' },
    ],
  },
  effects: {
    title: 'बिना सीमाओं वाला कैनवास।',
    lead: 'आपका एजेंट GPU प्रोग्राम सीधे Crystal के नेटिव रेंडरर में लिखता है।',
    panelsLabel: 'GPU इफ़ेक्ट',
    items: [
      {
        id: 'light',
        name: 'फ़िल',
        description: 'ऐसी रोशनी, ग्रेन और रंग जो कोई फ़िल पैनल नहीं बना सकता।',
      },
      {
        id: 'flow',
        name: 'मोशन',
        description: 'ऐसे इफ़ेक्ट जो फ़्रेम-दर-फ़्रेम, सीधे कैनवास पर चलते हैं।',
      },
      {
        id: 'lens',
        name: 'इंटरैक्शन',
        description: 'ऐसी सतहें जो पॉइंटर पर जवाब देती हैं। अपना पॉइंटर ले जाकर देखें।',
      },
    ],
  },
  toolkit: {
    title: 'डिज़ाइन टूल में जो चाहिए, सब कुछ।',
    lead: 'कॉम्पोनेंट, टोकन और ऑटो लेआउट। साथ में एक एजेंट भी।',
    agentAlt:
      'Crystal एडिटर: Lumen का प्राइसिंग पेज फ़्रेम दर फ़्रेम बनता है, उसकी लेयर्स आते ही सूची में दिखती हैं, फिर एक प्लान कार्ड चुना जाता है और उसके कॉम्पोनेंट की प्रॉपर्टीज़ दिखती हैं',
    rows: [
      {
        id: 'agent',
        capability: 'असली लेयर, फ़्रेम और कॉम्पोनेंट एडिट करने वाला एजेंट',
        detail: 'जो कुछ भी वह बनाता है, उसे आप हाथ से एडिट कर सकते हैं।',
      },
      {
        id: 'mcp',
        capability: 'आपके अपने एजेंट के लिए मुफ़्त, अनलिमिटेड MCP',
        detail: 'Claude Code, Cursor या अपने एजेंट को उसी कैनवस से जोड़ें।',
      },
      {
        id: 'plan',
        capability: 'आपके मौजूदा Claude या ChatGPT प्लान पर चलता है',
        detail: 'न कोई क्रेडिट खरीदना, न कोई दूसरा बिल।',
      },
      {
        id: 'components',
        capability: 'कॉम्पोनेंट, वेरिएंट और टोकन',
        detail: 'मेन कंपोनेंट बदलें, और हर इंस्टेंस उसके साथ बदल जाता है।',
      },
      {
        id: 'layout',
        capability: 'ऑटो लेआउट, कंस्ट्रेंट और कॉलम ग्रिड',
        detail: 'फ़्रेम ठीक वैसे रीसाइज़ होते हैं जैसा आप उम्मीद करते हैं।',
      },
      {
        id: 'themes',
        capability: 'टोकन के एक सेट से लाइट और डार्क थीम',
        detail: 'रंग अपने टोकन से जुड़े रहते हैं, हाथ से कभी कॉपी नहीं होते।',
      },
    ],
  },
  faq: {
    title: 'आपके सवाल, हमारे जवाब।',
    lead: 'डिज़ाइनर स्विच करने से पहले क्या पूछते हैं।',
    items: [
      {
        question: 'Crystal क्या है?',
        answer:
          'इंटरफ़ेस के लिए एक डिज़ाइन टूल, जिसे शुरू से AI एजेंट के साथ काम करने के लिए बनाया गया है। आप और एजेंट एक ही कैनवास पर, उन्हीं लेयर, फ़्रेम और कॉम्पोनेंट में काम करते हैं, इसलिए एजेंट जो भी बनाए, उसे आप पूरी तरह एडिट कर सकते हैं।',
      },
      {
        question: 'Crystal, Figma से कैसे अलग है?',
        answer:
          'यह आपको जाना-पहचाना लगेगा: कॉम्पोनेंट, वेरिएंट, टोकन, ऑटो लेआउट और कंस्ट्रेंट वैसे ही काम करते हैं जैसा आप उम्मीद करते हैं। फ़र्क यह है कि Crystal शुरू से ही एजेंट के काम करने के लिए बना है, और इसका नेटिव रेंडरर एजेंट को ऐसे इफ़ेक्ट के लिए GPU प्रोग्राम लिखने देता है जो आम एडिटर नहीं बना सकता।',
      },
      {
        question: 'क्या मुझे कोडिंग आनी चाहिए?',
        answer:
          'नहीं। आप बताइए कि क्या चाहिए, एजेंट उसे असली लेयरों में बना देगा। फिर आप उसे हाथ से निखारिए, ठीक वैसे ही जैसे किसी भी डिज़ाइन टूल में करते हैं।',
      },
      {
        question: 'एजेंट कौन-सा AI इस्तेमाल करता है?',
        answer:
          'आपका मौजूदा Claude या ChatGPT प्लान, न कोई क्रेडिट खरीदना, न कोई दूसरा बिल। आप Crystal के मुफ़्त, अनलिमिटेड MCP सर्वर के ज़रिए Claude Code, Cursor या अपना एजेंट भी जोड़ सकते हैं।',
      },
      {
        question: 'GPU इफ़ेक्ट क्या होते हैं?',
        answer:
          'छोटे प्रोग्राम जो एजेंट किसी फ़िल या इफ़ेक्ट के लिए लिखता है और जो Crystal के रेंडरर में चलते हैं: रोशनी, ग्रेन, मोशन, पॉइंटर पर प्रतिक्रिया देने वाली सतहें। इनकी हर वैल्यू एक कंट्रोल बन जाती है, जिसे आप प्रॉपर्टीज़ पैनल में बदल सकते हैं।',
      },
      {
        question: 'क्या मैं अपनी Figma फ़ाइलें ला सकता हूँ?',
        answer: 'हाँ। Crystal, Figma फ़ाइलें इंपोर्ट करता है।',
      },
      {
        question: 'मेरी फ़ाइलें कहाँ रखी जाती हैं?',
        answer:
          'आपके Mac पर। Crystal एक लोकल ऐप है: आपकी फ़ाइलें आपकी डिस्क की एक लाइब्रेरी में रहती हैं और बिना कनेक्शन के खुलती हैं। फ़ाइल से कुछ भी Crystal के सर्वर पर नहीं भेजा जाता; आपका AI प्रोवाइडर सिर्फ़ वही पाता है जो एजेंट उसे भेजता है।',
      },
      {
        question: 'क्या यह मुफ़्त है?',
        answer:
          'हाँ। हर फ़ीचर मुफ़्त है, न सीट, न प्लान, और इसका सोर्स GNU AGPL v3 के तहत GitHub पर है। Crystal हर Mac पर चलता है, Apple Silicon हो या Intel; Windows वर्शन पर काम चल रहा है।',
      },
    ],
  },
  download: {
    metadataTitle: 'Crystal डाउनलोड करें',
    metadataDescription:
      'Apple Silicon या Intel वाले Mac के लिए Crystal का नया स्टेबल रिलीज़ पाएँ।',
    heading: 'Crystal डाउनलोड करें।',
    headingLead: 'आपके Mac के लिए बना।',
    lead: 'मुफ़्त और ओपन सोर्स, Apple Silicon और Intel के लिए।',
    version: 'वर्शन',
    feedback: 'कोई बग मिला?',
    feedbackAction: 'हमें बताएँ',
  },
  downloadSection: {
    title: 'आज ही डिज़ाइन शुरू करें।',
    lead: 'बीटा हर Mac पर मुफ़्त है, Apple Silicon हो या Intel।',
    action: 'बीटा डाउनलोड करें',
    windowsNote: 'Windows या Linux पर हैं? चिंता न करें, हम इस पर काम कर रहे हैं।',
  },
  contact: {
    metadataTitle: 'संपर्क - Crystal',
    metadataDescription:
      'Crystal टीम से बात करें: hello@crystal.design पर लिखें, support@crystal.design पर मदद पाएँ, या GitHub पर बग रिपोर्ट करें।',
    heading: 'संपर्क।',
    headingLead: 'टीम से बात करें।',
    message: {
      label: 'Crystal टीम को लिखें',
      window: 'नया मैसेज',
      to: 'hello@crystal.design',
      subjectLabel: 'विषय',
      subject: 'एक डिज़ाइनर की ओर से नमस्ते',
      bodyLabel: 'मैसेज',
      bodyPlaceholder:
        'हमें बताएँ कि आप क्या डिज़ाइन करते हैं, Crystal से क्या चाहते हैं, या आपकी टीम इसे कैसे इस्तेमाल कर सकती है।',
      send: 'भेजें',
      sendNote: 'आपके मेल ऐप में खुलेगा',
    },
    channelsLabel: 'हमें लिखने के और तरीके',
    xLabel: 'X पर हमें लिखें',
    support: {
      label: 'ऐप में दिक्कत?',
      address: 'support@crystal.design',
    },
    bug: {
      label: 'कोई बग मिला?',
      action: 'GitHub पर रिपोर्ट करें',
      href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
    },
  },
  pricing: {
    metadataTitle: 'कीमत - Crystal',
    metadataDescription:
      'Crystal मुफ़्त और ओपन सोर्स है: न सीट, न प्लान, न क्रेडिट। एजेंट आपके मौजूदा AI प्लान पर चलता है, और सोर्स GNU AGPL v3 के तहत GitHub पर है।',
    heading: 'कीमत।',
    headingLead: 'मुफ़्त में इस्तेमाल करें।',
    question: 'कीमत?',
    title: 'आप Crystal मुफ़्त में इस्तेमाल कर सकते हैं,\nऔर यह ओपन सोर्स है।',
    lead: 'न सीट, न प्लान, न क्रेडिट। डाउनलोड करें, कोड पढ़ें, इसे अपना बनाएँ।',
    sourceAction: 'GitHub पर देखें',
    downloadAction: 'Mac के लिए डाउनलोड करें',
  },
  footer: {
    copyright: 'Crystal',
    columns: [
      {
        title: 'प्रोडक्ट',
        links: [
          { label: 'डाउनलोड', href: '/download' },
          { label: 'कीमत', href: '/pricing' },
        ],
      },
      {
        title: 'रिसोर्स',
        links: [
          { label: 'डॉक्स', href: '/docs' },
          { label: 'ब्लॉग', href: '/blog' },
          { label: 'संपर्क', href: '/contact' },
        ],
      },
      {
        title: 'कम्युनिटी',
        links: [
          {
            label: 'GitHub',
            href: 'https://github.com/crystal-inc/crystal',
            external: true,
          },
          { label: 'X', href: 'https://x.com/crystal_dsgn', external: true },
          {
            label: 'बग रिपोर्ट करें',
            href: 'https://github.com/crystal-inc/crystal/issues/new/choose',
            external: true,
          },
        ],
      },
      {
        title: 'कानूनी',
        links: [
          { label: 'सेवा की शर्तें', href: '/terms' },
          { label: 'प्राइवेसी पॉलिसी', href: '/privacy' },
        ],
      },
    ],
  },
  blog: {
    navigationLabel: 'हमारा ब्लॉग',
    navigationNew: 'नया',
    heading: 'ब्लॉग।',
    lead: 'Crystal बनाने वालों के नोट्स: प्रोडक्ट कैसे काम करता है, हम क्या शिप करते हैं और क्यों।',
    metadataTitle: 'ब्लॉग - Crystal',
    metadataDescription:
      'Crystal बनाने वाली टीम से प्रोडक्ट नोट्स, रिलीज़ और डिज़ाइन पर विचार। Crystal वह डिज़ाइन टूल है जिसमें AI एजेंट पहले से मौजूद है।',
    empty: 'अभी कुछ प्रकाशित नहीं हुआ है। पहली पोस्ट जल्द आ रही हैं।',
    allPosts: 'सभी पोस्ट',
    rss: 'RSS',
    draft: 'ड्राफ़्ट',
  },
  docs: {
    title: 'डॉक्स',
    heading: 'डॉक्स।',
    lead: 'Crystal कैसे काम करता है: कैनवास, एजेंट और आपकी फ़ाइलें।',
    metadataTitle: 'डॉक्स - Crystal',
    metadataDescription:
      'Crystal सीखें, वह डिज़ाइन टूल जिसमें AI एजेंट पहले से मौजूद है: फ़्रेम और ऑटो लेआउट, कॉम्पोनेंट, टोकन, बिल्ट-इन एजेंट, MCP से अपना एजेंट जोड़ना, और आपकी फ़ाइलें।',
    sidebarLabel: 'डॉक्स पेज',
    breadcrumbLabel: 'ब्रेडक्रम्ब',
    pagerLabel: 'और डॉक्स',
    tocLabel: 'इस पेज पर',
    searchLabel: 'डॉक्स में खोजें',
    searchPlaceholder: 'डॉक्स में खोजें…',
    searchEmpty: 'कोई पेज नहीं मिला। कम शब्दों से खोजें।',
    startHere: 'यहाँ से शुरू करें',
    previous: 'पिछला',
    next: 'अगला',
    callouts: { note: 'नोट', tip: 'टिप', warning: 'ध्यान दें' },
  },
  docPages: {
    editor: {
      title: 'कैनवास',
      description: 'एडिटर में ड्रॉ करें, लेआउट बनाएँ और डिज़ाइन सिस्टम तैयार करें।',
      pages: {
        'frames-and-auto-layout': {
          title: 'फ़्रेम और ऑटो लेआउट',
          menuLabel: 'फ़्रेम और ऑटो लेआउट',
          description:
            'लेयरों को फ़्रेम में रखें और ऑटो लेआउट से उनका साइज़ और स्पेसिंग तय होने दें।',
        },
        vectors: {
          title: 'वेक्टर',
          menuLabel: 'वेक्टर एडिटिंग',
          description: 'पाथ ड्रॉ और एडिट करें, और शेप जोड़ें।',
        },
        components: {
          title: 'कॉम्पोनेंट',
          description:
            'किसी डिज़ाइन को कॉम्पोनेंट बनाएँ और इंस्टेंस के रूप में दोबारा इस्तेमाल करें।',
        },
        programs: {
          title: 'प्रोग्राम',
          menuLabel: 'प्रोग्राम और शेडर',
          description:
            'एजेंट के लिखे शेडर फ़िल और इफ़ेक्ट, जिन्हें कंट्रोल से ट्यून किया जा सकता है।',
        },
        'design-tokens': {
          title: 'डिज़ाइन टोकन',
          description:
            'रंग, साइज़ और टाइप टोकन के रूप में, लाइट, डार्क और दूसरी थीम के साथ।',
        },
      },
    },
    agents: {
      title: 'एजेंट के साथ काम',
      description: 'बिल्ट-इन एजेंट से डिज़ाइन करें, या अपना एजेंट जोड़ें।',
      pages: {
        'built-in-agent': {
          title: 'बिल्ट-इन एजेंट',
          description:
            'स्क्रीन के बारे में बताइए, एजेंट उसे आपके कैनवास पर असली लेयरों में बना देगा।',
        },
        'connect-your-agent': {
          title: 'अपना एजेंट जोड़ें',
          menuLabel: 'अपना एजेंट लाएँ',
          description:
            'Claude Code, Codex, Cursor या किसी भी MCP क्लाइंट को कैनवास एडिट करने दें।',
        },
        'crystal-format': {
          title: '.crystal फ़ॉर्मेट',
          description: 'वह टेक्स्ट फ़ॉर्मेट जिसमें एजेंट डिज़ाइन पढ़ते और लिखते हैं।',
        },
      },
    },
    files: {
      title: 'फ़ाइलें और एक्सपोर्ट',
      description: 'अपना काम सहेजें, लाएँ और बाहर भेजें।',
      pages: {
        'files-and-pages': {
          title: 'फ़ाइलें और पेज',
          menuLabel: 'फ़ाइलें और पेज',
          description: 'Crystal फ़ाइल अपने पेज और कैनवास कैसे रखती है।',
        },
        import: {
          title: 'इंपोर्ट',
          menuLabel: 'Figma और वेब से इंपोर्ट',
          description: 'Figma, किसी .crystal फ़ाइल या वेब पेज से फ़ाइल शुरू करें।',
        },
        export: {
          title: 'एक्सपोर्ट',
          description: 'डिज़ाइन को इमेज, PDF, वीडियो या .crystal फ़ाइल के रूप में भेजें।',
        },
        'mac-app': {
          title: 'Mac ऐप',
          description: 'आपके Mac पर Crystal, आपकी फ़ाइलें आपकी डिस्क पर।',
        },
      },
    },
  },
  blogPosts: {
    'introducing-crystal': {
      title: 'पेश है Crystal',
      description:
        'AI एजेंट वाला डिज़ाइन टूल: एक कैनवास, जहाँ आप और एजेंट एक ही लेयर एडिट करते हैं।',
      author: 'Crystal टीम',
    },
  },
  macDownload: {
    appleSilicon: 'Apple Silicon',
    intel: 'Intel',
    downloadFor: '{chip} के लिए डाउनलोड करें',
    otherVersion: 'दूसरा वर्शन',
    chooseVersion: 'अपने Mac का वर्शन चुनें',
    chipHint: 'अपनी चिप जानने के लिए Apple मेन्यू → About This Mac चुनें।',
    unsupported: 'सिर्फ़ macOS सपोर्टेड है',
    unavailable: 'Mac इंस्टॉलर अभी कुछ समय के लिए उपलब्ध नहीं हैं।',
    tryAgain: 'फिर से कोशिश करें',
  },
  waitlist: {
    metadataTitle: 'वेटलिस्ट में शामिल हों — Crystal',
    metadataDescription:
      'Crystal की वेटलिस्ट में शामिल हों, एक डिज़ाइन कैनवास जिसमें AI पहले से है। अपना ईमेल छोड़ें, आपका इनविटेशन तैयार होते ही हम संपर्क करेंगे।',
    label: 'अर्ली एक्सेस',
    visual: ['जगह बनाइए', 'अपने अगले आइडिया के लिए।'],
    title: 'वेटलिस्ट में शामिल हों।',
    description: 'Crystal आज़माने का इनविटेशन पाने के लिए अपना ईमेल छोड़ें।',
    formLabel: 'वेटलिस्ट में शामिल हों',
    emailLabel: 'ईमेल पता',
    newsletter: 'मुझे प्रोडक्ट अपडेट भेजें',
    optional: '(वैकल्पिक)',
    submit: 'वेटलिस्ट में शामिल हों',
    submitting: 'शामिल हो रहे हैं…',
    privacyBefore: 'हमारी',
    privacyLink: 'प्राइवेसी पॉलिसी',
    privacyAfter: ' पढ़ें।',
    successTitle: 'आप लिस्ट में हैं।',
    successDescription: 'आपका इनविटेशन तैयार होते ही हम आपको ईमेल करेंगे।',
    successAction: 'Crystal पर वापस जाएँ',
    error: 'कुछ गड़बड़ हो गई। कृपया फिर से कोशिश करें।',
  },
  invite: {
    metadataTitle: 'Crystal इनविटेशन',
    label: 'आपका इनविटेशन',
    title: 'आपको Crystal पर बुलाया गया है।',
    description: 'एक्सेस पाने और Mac डाउनलोड लिंक पाने के लिए अपना ईमेल डालें।',
    formLabel: 'Crystal का एक्सेस पाएँ',
    emailLabel: 'ईमेल पता',
    submit: 'एक्सेस पाएँ',
    submitting: 'एक्सेस मिल रहा है…',
    loadingTitle: 'Crystal इनविटेशन',
    loading: 'आपका इनविटेशन खुल रहा है…',
    unavailableTitle: 'यह इनविटेशन उपलब्ध नहीं है।',
    unavailable: 'आयोजक से नया इनविटेशन माँगें।',
    failedTitle: 'आपका इनविटेशन नहीं खुल सका।',
    retry: 'कृपया थोड़ी देर बाद फिर से कोशिश करें।',
    submitFailed: 'हम आपका अनुरोध नहीं भेज सके।',
    invalidEmail: 'सही ईमेल पता डालें।',
    tryAgain: 'फिर से कोशिश करें',
    confirmation: 'अपना ईमेल देखें',
  },
  common: {
    home: 'Crystal होम',
    footerLabel: 'फ़ुटर',
    legalLabel: 'कानूनी',
    terms: 'शर्तें',
    privacy: 'प्राइवेसी',
    goBack: 'वापस जाएँ',
    language: 'भाषा',
    notFoundTitle: 'पेज नहीं मिला।',
    notFoundLead: 'आप जो पेज ढूँढ रहे हैं, वह यहाँ नहीं है।',
    notFoundAction: 'Crystal पर वापस जाएँ',
  },
} as const;
