/**
 * Starter templates and seeded demo project for MonadBuilder+ Edge API.
 * Each template ships with real, editable components compatible with
 * artifacts/monad-builder/src/components/builder/palette.ts.
 */

const NOW = "2026-12-29T00:00:00.000Z";
const MONAD_RPC = "https://testnet-rpc.monad.xyz";
const MONAD_CHAIN_ID = 10143;
const WMON_ADDRESS = "0x760AfE86e5de5fa0Ee542fc7B7B713e1c5425701";

export const STARTER_TEMPLATES = [
  {
    id: 1,
    name: "Community Poll",
    description: "Run a quick group poll or community vote with live results — no code or wallet required to preview.",
    category: "dao",
    thumbnailUrl: null,
    isDefault: true,
    createdAt: NOW,
    components: [
      {
        id: "poll-hero",
        type: "hero-section",
        order: 0,
        props: {
          title: "Community Poll",
          subtitle: "Cast your vote and help decide what we build next.",
        },
      },
      {
        id: "poll-stats",
        type: "stats-row",
        order: 1,
        props: {
          items: 3,
          stats: [
            { label: "Total Votes", value: "128" },
            { label: "Quorum", value: "64%" },
            { label: "Status", value: "Open" },
          ],
        },
      },
      {
        id: "poll-vote",
        type: "dao-vote",
        order: 2,
        props: {
          title: "Proposal #1: Which feature should ship next?",
          description: "Vote For to prioritize mobile templates, or Against to prioritize analytics.",
          chainId: MONAD_CHAIN_ID,
        },
      },
      {
        id: "poll-note",
        type: "paragraph",
        order: 3,
        props: {
          text: "Share this link with your group so everyone can weigh in. Connect a wallet only if you want on-chain Monad Testnet recording.",
        },
      },
      {
        id: "poll-cta",
        type: "button",
        order: 4,
        props: {
          label: "Share Poll Link",
          variant: "default",
        },
      },
    ],
  },
  {
    id: 2,
    name: "Creator Page",
    description: "A clean link-in-bio and showcase page for creators, artists, and builders to share drops and updates.",
    category: "nft",
    thumbnailUrl: null,
    isDefault: true,
    createdAt: NOW,
    components: [
      {
        id: "creator-hero",
        type: "hero-section",
        order: 0,
        props: {
          title: "Alex Rivera — Digital Creator",
          subtitle: "Art drops, behind-the-scenes notes, and community links in one place.",
        },
      },
      {
        id: "creator-bio-heading",
        type: "heading",
        order: 1,
        props: {
          text: "Featured Collection",
          level: "h2",
        },
      },
      {
        id: "creator-bio",
        type: "paragraph",
        order: 2,
        props: {
          text: "Welcome to my creator hub. Browse recent pieces below, follow upcoming releases, or reach out for collaborations.",
        },
      },
      {
        id: "creator-gallery",
        type: "nft-gallery",
        order: 3,
        props: {
          columns: 3,
          title: "Latest Drops",
        },
      },
      {
        id: "creator-card",
        type: "card",
        order: 4,
        props: {
          title: "Weekly Newsletter & Early Access",
          description: "Join the list to get notified before the next drop opens.",
        },
      },
      {
        id: "creator-cta",
        type: "button",
        order: 5,
        props: {
          label: "Follow Creator",
          variant: "default",
        },
      },
    ],
  },
  {
    id: 3,
    name: "Lesson & Quiz Page",
    description: "Teach a concept with step-by-step takeaways, an interactive quiz, and a completion badge.",
    category: "custom",
    thumbnailUrl: null,
    isDefault: true,
    createdAt: NOW,
    components: [
      {
        id: "lesson-hero",
        type: "hero-section",
        order: 0,
        props: {
          title: "Interactive Lesson: Fast Web Apps 101",
          subtitle: "Read the 3-minute guide, test your knowledge, and unlock your completion badge.",
        },
      },
      {
        id: "lesson-card",
        type: "learn-card",
        order: 1,
        props: {
          title: "Core Concept: Parallel Execution",
          description: "Learn how modern apps and blockchains process independent tasks at the same time instead of one by one.",
          steps: [
            "Identify independent tasks that do not share state",
            "Run them concurrently for lower latency",
            "Verify the final result cleanly",
          ],
          reward: "Practice Badge",
          moduleId: "lesson-starter-1",
        },
      },
      {
        id: "lesson-quiz",
        type: "quiz-widget",
        order: 2,
        props: {
          question: "Why does parallel execution make an app feel faster?",
          options: [
            "It skips validation",
            "It processes independent work at the same time",
            "It uses larger fonts",
            "It disables caching",
          ],
          correctIndex: 1,
          reward: "Practice Badge",
          moduleId: "lesson-quiz-1",
        },
      },
      {
        id: "lesson-badge",
        type: "reward-badge",
        order: 3,
        props: {
          title: "Fast Learner",
          description: "Completed the starter interactive lesson and quiz",
          icon: "🎓",
          rarity: "Starter",
          reward: "Practice Badge",
        },
      },
    ],
  },
  {
    id: 4,
    name: "Token Swap Desk",
    description: "A starter DeFi swap interface pre-configured with Monad Testnet parameters and a live price chart.",
    category: "defi",
    thumbnailUrl: null,
    isDefault: false,
    createdAt: NOW,
    components: [
      {
        id: "defi-hero",
        type: "hero-section",
        order: 0,
        props: {
          title: "Monad Testnet Swap Desk",
          subtitle: "Preview a fast token swap UI configured for Monad Testnet (Chain ID 10143).",
        },
      },
      {
        id: "defi-wallet",
        type: "wallet-connect",
        order: 1,
        props: {
          label: "Connect Wallet",
          chainId: MONAD_CHAIN_ID,
          rpcUrl: MONAD_RPC,
          networkName: "Monad Testnet",
        },
      },
      {
        id: "defi-swap",
        type: "token-swap",
        order: 2,
        props: {
          fromToken: "USDC",
          toToken: "MON",
          chainId: MONAD_CHAIN_ID,
          rpcUrl: MONAD_RPC,
        },
      },
      {
        id: "defi-chart",
        type: "price-chart",
        order: 3,
        props: {
          asset: "MON",
          interval: "24h",
          chainId: MONAD_CHAIN_ID,
        },
      },
    ],
  },
  {
    id: 5,
    name: "Token Launchpad",
    description: "Present a token overview with supply highlights, balance check, and a price chart.",
    category: "token",
    thumbnailUrl: null,
    isDefault: false,
    createdAt: NOW,
    components: [
      {
        id: "token-hero",
        type: "hero-section",
        order: 0,
        props: {
          title: "Token Overview & Launchpad",
          subtitle: "Share token utility, live testnet metrics, and community milestones.",
        },
      },
      {
        id: "token-balance",
        type: "token-balance",
        order: 1,
        props: {
          token: "MON",
          chainId: MONAD_CHAIN_ID,
          contractAddress: WMON_ADDRESS,
        },
      },
      {
        id: "token-chart",
        type: "price-chart",
        order: 2,
        props: {
          asset: "MON",
          interval: "24h",
          chainId: MONAD_CHAIN_ID,
        },
      },
      {
        id: "token-info",
        type: "card",
        order: 3,
        props: {
          title: "Testnet Practice Mode",
          description: "All metrics and wallet connections target Monad Testnet (10143).",
        },
      },
    ],
  },
  {
    id: 6,
    name: "Portfolio Tracker",
    description: "Track wallet balances and recent Monad Testnet activity in a clean dashboard.",
    category: "portfolio",
    thumbnailUrl: null,
    isDefault: false,
    createdAt: NOW,
    components: [
      {
        id: "port-hero",
        type: "hero-section",
        order: 0,
        props: {
          title: "Portfolio Dashboard",
          subtitle: "Check balances and recent testnet transactions at a glance.",
        },
      },
      {
        id: "port-wallet",
        type: "wallet-connect",
        order: 1,
        props: {
          label: "Connect Wallet",
          chainId: MONAD_CHAIN_ID,
          rpcUrl: MONAD_RPC,
          networkName: "Monad Testnet",
        },
      },
      {
        id: "port-balance",
        type: "token-balance",
        order: 2,
        props: {
          token: "MON",
          chainId: MONAD_CHAIN_ID,
          contractAddress: WMON_ADDRESS,
        },
      },
      {
        id: "port-feed",
        type: "transaction-feed",
        order: 3,
        props: {
          limit: 5,
          title: "Recent Activity",
          explorerUrl: "https://testnet.monadexplorer.com",
        },
      },
    ],
  },
];

export const SEEDED_DEMO_PROJECT = {
  id: 7,
  name: "MonadBuilder+ Interactive Demo",
  description: "A sample community poll and creator showcase built with MonadBuilder+ starter components.",
  templateId: 1,
  components: STARTER_TEMPLATES[0].components,
  theme: { primaryColor: "#836EF9", backgroundColor: "#0a0a0f", fontFamily: "Inter" },
  status: "published",
  publishedSlug: "monadbuilder-demo",
  contractAddress: null,
  deployTxHash: null,
  ownerId: null,
  createdAt: NOW,
  updatedAt: NOW,
};
