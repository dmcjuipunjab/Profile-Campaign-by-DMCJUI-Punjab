export interface CampaignConfig {
  eyebrow: string;
  headlineLine1: string;
  headlineLine2: string;
  meta: string;
  activeFrameUrl: string;
  slideUrls: string[];
  updatedAt?: number;
  updatedBy?: string;
}

export interface SupporterStats {
  count: number;
  updatedAt?: number;
}

export interface CampaignFrame {
  id: string;
  name: string;
  url: string;
  storagePath?: string;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt?: number;
  createdBy?: string;
}

export interface GalleryImage {
  id: string;
  title: string;
  url: string;
  storagePath: string;
  width: number;
  height: number;
  sizeBytes: number;
  mimeType: 'image/jpeg';
  includedInSlider: boolean;
  createdAt?: number;
  createdBy?: string;
}

export interface CutoutBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  hasEnclosedCutout: boolean;
}

export const DEFAULT_FRAME_URL = '/assets/aistudio/CAMPAIGN_d5bd1897.png';

export const DEFAULT_SLIDE_URLS: string[] = [
  '/assets/aistudio/WhatsApp_Image_2026-11-27_at_4.00.09_PM__3__60c1325e.jpeg',
  '/assets/aistudio/WhatsApp_Image_2026-11-27_at_4.00.09_PM_68e53fc3.jpeg',
  '/assets/aistudio/WhatsApp_Image_2026-11-27_at_4.00.09_PM__1__470ffc7c.jpeg',
  '/assets/aistudio/WhatsApp_Image_2026-11-27_at_4.00.09_PM__2__112c8360.jpeg',
  '/assets/aistudio/WhatsApp_Image_2026-11-27_at_4.00.09_PM__4__01cd478e.jpeg',
];

export const DEFAULT_CAMPAIGN_CONFIG: CampaignConfig = {
  eyebrow: 'Official Profile Campaign Studio',
  headlineLine1: 'Jurrat-o-Istaqamat Ka Nishan',
  headlineLine2: 'Maulana Fazl ur Rehman',
  meta: '',
  activeFrameUrl: DEFAULT_FRAME_URL,
  slideUrls: DEFAULT_SLIDE_URLS,
};
