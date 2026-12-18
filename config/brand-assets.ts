/** Local artwork shared by the homepage and all XiaoAn avatars. */
export const brandAssets = {
  avatar: '/brand/xiaoan-avatar.svg',
  avatarSize: 'cover',
  /** 1200×630 link-preview card (Open Graph / Twitter). */
  shareImage: '/og-image.png',
  homeIntro: '/brand/landing/star.svg',
  homeWelcome: '/brand/landing/welcome.svg',
  contact: '/brand/landing/stamp.webp',
  conversation: '/brand/support-conversation.png',
  values: {
    safety: '/brand/landing/safe.webp',
    trust: '/brand/landing/trust.webp',
    privacy: '/brand/value-privacy-source.png',
    homePrivacy: '/brand/landing/private.webp',
  },
  help: {
    understand: '/brand/landing/gavel.webp',
    safety: '/brand/landing/door.webp',
    legal: '/brand/landing/law.webp',
    rebuild: '/brand/landing/house.webp',
  },
} as const
