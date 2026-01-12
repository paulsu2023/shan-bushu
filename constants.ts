
import { AspectRatio, VideoMode, ImageResolution } from './types';

// Using Gemini 3.0 Pro for high-level reasoning/analysis
export const GEMINI_MODEL_ANALYSIS = 'gemini-3-pro-preview';

// Fallback model with higher quotas/rate limits (Gemini 2.5 Flash)
export const GEMINI_MODEL_ANALYSIS_FALLBACK = 'gemini-2.5-flash';

// Using Gemini 3.0 Pro Image (Banana Pro equivalent) for high quality assets
export const GEMINI_MODEL_IMAGE = 'gemini-3-pro-image-preview'; 

// Fallback Image Model (Flash Image)
export const GEMINI_MODEL_IMAGE_FALLBACK = 'gemini-2.5-flash-image';

// TTS Model
export const GEMINI_MODEL_TTS = 'gemini-2.5-flash-preview-tts';

export const TARGET_MARKETS = [
  { value: 'US', label: 'United States (美国)', language: 'English', culture: 'Western, diverse American style' },
  { value: 'UK', label: 'United Kingdom (英国) [暂未开放]', language: 'English', culture: 'Western, British style', disabled: true },
  { value: 'TH', label: 'Thailand (泰国) [暂未开放]', language: 'Thai', culture: 'Thai ethnicity, Southeast Asian style', disabled: true },
  { value: 'MY', label: 'Malaysia (马来西亚) [暂未开放]', language: 'Malay', culture: 'Malay/Chinese/Indian mix, Southeast Asian style', disabled: true },
  { value: 'VN', label: 'Vietnam (越南) [暂未开放]', language: 'Vietnamese', culture: 'Vietnamese ethnicity, Southeast Asian style', disabled: true },
  { value: 'ID', label: 'Indonesia (印尼) [暂未开放]', language: 'Indonesian', culture: 'Indonesian ethnicity, Southeast Asian style', disabled: true },
  { value: 'PH', label: 'Philippines (菲律宾) [暂未开放]', language: 'Tagalog/English', culture: 'Filipino ethnicity, Southeast Asian style', disabled: true },
  { value: 'JP', label: 'Japan (日本) [暂未开放]', language: 'Japanese', culture: 'Japanese ethnicity, modern Japanese style', disabled: true },
  { value: 'KR', label: 'South Korea (韩国) [暂未开放]', language: 'Korean', culture: 'Korean ethnicity, modern Korean style', disabled: true },
  { value: 'DE', label: 'Germany (德国) [暂未开放]', language: 'German', culture: 'German/European ethnicity', disabled: true },
  { value: 'FR', label: 'France (法国) [暂未开放]', language: 'French', culture: 'French/European ethnicity', disabled: true },
];

export const ASPECT_RATIOS = [
  { value: AspectRatio.Ratio_9_16, label: '9:16 (竖屏通用)' },
  { value: AspectRatio.Ratio_16_9, label: '16:9 (横屏通用)' },
  { value: AspectRatio.Ratio_1_1, label: '1:1 (正方形)' },
  { value: AspectRatio.Ratio_3_4, label: '3:4 (肖像)' },
  { value: AspectRatio.Ratio_4_3, label: '4:3 (传统)' },
];

export const IMAGE_RESOLUTIONS = [
  { value: ImageResolution.Res_1K, label: '1K (标准)' },
  { value: ImageResolution.Res_2K, label: '2K (高清 - 推荐)' },
  { value: ImageResolution.Res_4K, label: '4K (超清)' },
];

export const VIDEO_MODES = [
  { value: VideoMode.Standard, label: '首帧图 (仅生成首图)' },
  { value: VideoMode.StartEnd, label: '连贯模式 (首图+尾图)' },
  { value: VideoMode.Intermediate, label: '运镜控制模式 (首图+草稿+尾图)' },
];

export const VOICE_OPTIONS = ['Kore', 'Fenrir', 'Puck', 'Charon', 'Zephyr'];

export const CAMERA_OPTIONS = [
  { value: 'iPhone 16 Pro Max', label: 'iPhone 16 Pro Max (默认)' },
  { value: 'iPhone 15 Pro Max', label: 'iPhone 15 Pro Max' },
  { value: 'iPhone 17 Pro Max', label: 'iPhone 17 Pro Max (未来概念)' },
  { value: 'Sony A7S III', label: 'Sony A7S III (主流微单)' },
  { value: 'Canon EOS R5', label: 'Canon EOS R5 (商业摄影)' },
  { value: 'ARRI Alexa Mini', label: 'ARRI Alexa Mini (电影感)' },
];

export const MODEL_OPTIONS = [
  { value: 'gemini-3-pro-image-preview', label: 'Banana Pro (顶级画质)' },
  { value: 'gemini-2.5-flash-image', label: 'Banana (快速经济)' },
];