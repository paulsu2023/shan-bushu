

import { GoogleGenAI, Type, Modality, GenerateContentResponse } from "@google/genai";
import { GEMINI_MODEL_ANALYSIS, GEMINI_MODEL_IMAGE, GEMINI_MODEL_TTS, VOICE_OPTIONS, GEMINI_MODEL_ANALYSIS_FALLBACK, GEMINI_MODEL_IMAGE_FALLBACK, TARGET_MARKETS } from "../constants";
import { ProductData, AspectRatio, ImageResolution, SceneDraft } from "../types";

// Helper to ensure API Key exists or guide user to select it
const getClient = async (): Promise<GoogleGenAI> => {
  // @ts-ignore
  if (window.aistudio && window.aistudio.hasSelectedApiKey) {
    // @ts-ignore
    const hasKey = await window.aistudio.hasSelectedApiKey();
    if (!hasKey) {
       // @ts-ignore
       await window.aistudio.openSelectKey();
    }
  }
  return new GoogleGenAI({ apiKey: process.env.API_KEY });
};

// Retry Helper
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY = 2000;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function withRetry<T>(operation: () => Promise<T>, retries = MAX_RETRIES, delay = INITIAL_RETRY_DELAY): Promise<T> {
  try {
    return await operation();
  } catch (error: any) {
    const msg = error.message || '';
    const status = error.status || error.code;
    
    // Check for overloaded (503), internal server error (500), or rate limit (429)
    const isOverloaded = msg.includes('overloaded') || status === 503;
    const isInternalError = status === 500;
    // Enhanced 429 check (Resource Exhausted)
    const isRateLimit = status === 429 || msg.includes('exhausted') || msg.includes('quota') || msg.includes('RESOURCE_EXHAUSTED');
    
    // We retry 429s a few times with backoff, but usually it requires model switching
    if (retries > 0 && (isOverloaded || isInternalError || isRateLimit)) {
      console.warn(`Gemini API Warning: ${msg} (Status: ${status}). Retrying in ${delay}ms...`);
      await sleep(delay);
      return withRetry(operation, retries - 1, delay * 2);
    }
    throw error;
  }
}

// Helper: Check if error is a quota error
const isQuotaError = (error: any) => {
    const msg = error.message || '';
    const status = error.status || error.code;
    return status === 429 || msg.includes('exhausted') || msg.includes('quota') || msg.includes('RESOURCE_EXHAUSTED');
};

// Helper: Convert Raw PCM to WAV
const pcmToWav = (base64PCM: string, sampleRate: number = 24000): string => {
  const binaryString = atob(base64PCM);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }

  // Create WAV headers
  const wavHeader = new ArrayBuffer(44);
  const view = new DataView(wavHeader);

  const writeString = (view: DataView, offset: number, string: string) => {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  };

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + len, true); // ChunkSize
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size
  view.setUint16(20, 1, true); // AudioFormat (1 = PCM)
  view.setUint16(22, 1, true); // NumChannels (Mono)
  view.setUint32(24, sampleRate, true); // SampleRate
  view.setUint32(28, sampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeString(view, 36, 'data');
  view.setUint32(40, len, true); // Subchunk2Size

  // Combine header and data
  const headerBytes = new Uint8Array(wavHeader);
  const wavBytes = new Uint8Array(headerBytes.length + bytes.length);
  wavBytes.set(headerBytes);
  wavBytes.set(bytes, headerBytes.length);

  // Convert to Base64
  let binary = '';
  // Process in chunks to avoid stack overflow
  const chunkSize = 8192;
  for (let i = 0; i < wavBytes.length; i += chunkSize) {
    const chunk = wavBytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

// Client-side Veo Manifest Construction (Instant)
const formatVeoManifest = (scene: any): string => {
    const manifest = {
        veo_production_manifest: {
            version: "4.0",
            shot_summary: scene.visual_en || scene.visual,
            description: "Cinematic commercial video.", // CHANGED: Removed "Industrial-grade" to avoid factory hallucinations
            global_settings: {
                input_assets: { reference_image: "Start Frame" },
                output_specifications: {
                    resolution: "1080p",
                    aspect_ratio_lock: { enabled: true },
                    color_space: "Rec. 2020",
                    dynamic_range: "HDR"
                },
                rendering_pipeline: {
                    engine: "Physically-Based Rendering (PBR)",
                    light_transport: "Path Tracing"
                }
            },
            director_mandates: {
                positive_mandates: [
                    "The video MUST start with the provided start frame.",
                    "Maintenance of texture, lighting, and resolution from the start frame is critical at 0s, 2s, 4s, and 6s."
                ],
                negative_mandates: [
                    "NO smooth or stable camera motion if action is chaotic.",
                    "NO morphing of character features.",
                    "NO lowering of resolution or quality.",
                    "NO warehouses, factories, or industrial backgrounds unless explicitly requested." // Explicit negative mandate
                ]
            },
            timeline_script: [
                {
                    time_start: "0.0s",
                    time_end: "8.0s",
                    description: scene.visual_en || scene.visual,
                    elements: {
                        visuals: {
                            subject_action: scene.action_en || scene.action,
                            background_action: "Consistent environment",
                            consistency_check: "At 0s, 2s, 4s, 6s: Ensure absolute consistency."
                        },
                        camera: {
                            primary_movement: scene.camera_en || scene.camera,
                            movement_description: "Cinematic execution",
                            speed: "Normal"
                        },
                        audio_scape: {
                            dialogue: { transcript: scene.dialogue },
                            sfx: ["Ambient noise"],
                            ambient: "Natural room tone"
                        }
                    }
                }
            ]
        }
    };
    return JSON.stringify(manifest, null, 2);
};

// 1. Multi-Agent Product Analysis & Script Generation
export const analyzeProduct = async (
  product: ProductData, 
  sceneCount: number
): Promise<any> => {
  const client = await getClient();
  const assignedVoice = VOICE_OPTIONS[Math.floor(Math.random() * VOICE_OPTIONS.length)];
  const market = TARGET_MARKETS.find(m => m.value === product.targetMarket) || TARGET_MARKETS[0];
  const hasUserBackgrounds = product.backgroundImages && product.backgroundImages.length > 0;

  // IMPORTANT: Prioritize User Creative Ideas
  const creativeInstruction = product.creativeIdeas && product.creativeIdeas.trim().length > 0 
    ? `
    🔥 CRITICAL PRIORITY - USER CREATIVE DIRECTION 🔥:
    The user has explicitly provided the following creative ideas:
    "${product.creativeIdeas}"
    
    YOU MUST EXECUTE THESE IDEAS EXACTLY. 
    1. Ignore standard marketing formulas if they conflict with the user's idea.
    2. If the user asks for a specific plot, character action, or visual style (e.g., "Cyberpunk", "ASMR", "Comedy", "Dark"), YOU MUST USE IT.
    3. The analysis strategy and hooks must be derived directly from these user ideas.
    4. Do not override the user's vision with "safe" or "generic" e-commerce tropes.
    ` 
    : "No specific user creative direction provided. Use your expert judgment to create the best converting content.";

  const systemInstruction = `
  你是一个由5位专家组成的顶级TikTok电商创意团队（面向 **${market.label}** 市场）：

  1. **产品分析师**：负责识别产品规格、材质、用途。
  2. **营销大师**：负责挖掘痛点、设计强钩子（Hook）。
  3. **品牌专家**：确保内容符合品牌调性。
  4. **导演大师**：设计分镜、运镜、画面内容。
     - **背景规则 (绝对一致性)**: 
       - 如果用户提供了背景图，必须使用。
       - 如果用户**没有**提供背景图，请设定一个**唯一**的核心高格调场景（如 "Modern minimalist living room", "Cozy Bedroom", "Sunlit Studio"）。**严禁**随意切换场景。
       - **负面提示 (Negative Constraints)**: 除非产品是大型工业设备，否则**绝对禁止**生成工厂 (Factory)、仓库 (Warehouse)、杂乱的货架 (Messy Shelves) 或昏暗的工业环境。背景必须干净、高级、生活化。
     - **模特规则**: 分镜中的人物必须符合 **${market.culture}** 的种族和审美特征。
  5. **TikTok 合规专员**: 负责审查内容是否符合 **${market.label}** 的 TikTok 广告政策。

  ${creativeInstruction}

  你的目标是：生成一份高转化率、强钩子、符合当地文化的TikTok带货视频脚本。

  **输出语言规则 (必须严格遵守)**:
  1. **分析报告部分** (productType, sellingPoints, targetAudience, hook, painPoints, strategy, complianceCheck): **全部使用中文输出**。
  2. **分镜脚本-展示部分** (visual, action, camera): **必须使用中文**。
  3. **分镜脚本-翻译部分** (dialogue_cn): **必须使用中文**。
  4. **分镜脚本-生成部分** (visual_en, action_en, camera_en, prompt): **必须使用英文** (用于AI生成高质量画面)。
  5. **对白 (dialogue)**: **必须使用地道的 ${market.language}** (用于TTS配音)。

  **输出结构要求**：
  - **Compliance Report**: 提供合规性检查结果 (riskLevel, report, culturalNotes)。Report和Notes用中文。
  - **Scenes**: 
    - visual (中文): 包含详细的画面描述。**Scene 1 必须详细定义模特和背景**。
    - visual_en (英文): 对应的英文描述，用于生成提示词。
    - action (中文): 动作描述。
    - action_en (英文): 动作英文描述。
    - camera (中文): 运镜描述。
    - camera_en (英文): 运镜英文描述。
    - dialogue: 地道的 ${market.language}。
    - dialogue_cn: 对应的中文翻译。
  
  请确保脚本首尾呼应，开头3秒必须有强烈的视觉或语言钩子。
  `;

  // Prepare content parts
  const parts: any[] = [];
  
  // Images
  [...product.images, ...product.modelImages, ...product.backgroundImages].forEach(base64 => {
    parts.push({ inlineData: { mimeType: 'image/jpeg', data: base64 } });
  });

  if (product.referenceVideo) {
      parts.push({ inlineData: { mimeType: product.referenceVideo.mimeType, data: product.referenceVideo.data } });
  }

  let promptText = `Generate a ${sceneCount} scene TikTok script for target market: ${market.label}.`;
  
  if (product.referenceVideo) {
      promptText += ` Analyze the Reference Video for pacing and hook structure. Ignore scene count, determine optimal count.`;
  }
  
  promptText += `
  Product: ${product.title || "Not specified"}
  Description: ${product.description || "Not specified"}
  
  REMEMBER: Scene 1 Prompt MUST define the specific model look. Scene 2+ MUST copy that description EXACTLY.
  NO WAREHOUSES OR FACTORIES. Use Home/Studio settings.
  ENSURE 'visual', 'action', 'camera' are in CHINESE.
  `;

  parts.push({ text: promptText });

  const generationConfig: any = {
      systemInstruction,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          productType: { type: Type.STRING, description: "中文" },
          sellingPoints: { type: Type.STRING, description: "中文" },
          targetAudience: { type: Type.STRING, description: "中文" },
          hook: { type: Type.STRING, description: "中文" },
          painPoints: { type: Type.STRING, description: "中文" },
          strategy: { type: Type.STRING, description: "中文" },
          assignedVoice: { type: Type.STRING },
          complianceCheck: {
            type: Type.OBJECT,
            properties: {
                isCompliant: { type: Type.BOOLEAN },
                riskLevel: { type: Type.STRING, enum: ["Safe", "Warning", "High Risk"] },
                report: { type: Type.STRING, description: "中文" },
                culturalNotes: { type: Type.STRING, description: "中文" }
            },
            required: ["isCompliant", "riskLevel", "report", "culturalNotes"]
          },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                visual: { type: Type.STRING, description: "中文画面描述" },
                visual_en: { type: Type.STRING, description: "English visual description" },
                action: { type: Type.STRING, description: "中文动作描述" },
                action_en: { type: Type.STRING, description: "English action description" },
                camera: { type: Type.STRING, description: "中文运镜描述" },
                camera_en: { type: Type.STRING, description: "English camera description" },
                dialogue: { type: Type.STRING, description: "Target language dialogue" },
                dialogue_cn: { type: Type.STRING, description: "中文对白翻译" },
                prompt: {
                    type: Type.OBJECT,
                    properties: {
                        imagePrompt: { type: Type.STRING, description: "Detailed English prompt for Image/Video generation." }
                    },
                    required: ["imagePrompt"]
                }
              },
              required: ["id", "visual", "visual_en", "action", "action_en", "camera", "camera_en", "dialogue", "dialogue_cn", "prompt"]
            }
          }
        },
        required: ["productType", "sellingPoints", "targetAudience", "hook", "painPoints", "strategy", "complianceCheck", "scenes"]
      }
  };

  let response: GenerateContentResponse;
  
  try {
      // Try Primary Model (Pro)
      response = await withRetry(() => client.models.generateContent({
        model: GEMINI_MODEL_ANALYSIS,
        contents: { parts },
        config: generationConfig
      }));
  } catch (error: any) {
      if (isQuotaError(error)) {
          console.warn("Primary model quota exhausted. Switching to Fallback (Flash)...");
          try {
             response = await withRetry(() => client.models.generateContent({
                model: GEMINI_MODEL_ANALYSIS_FALLBACK,
                contents: { parts },
                config: generationConfig
             }));
          } catch (fallbackError) {
             throw fallbackError;
          }
      } else {
          throw error;
      }
  }

  let jsonText = response.text || '{}';
  
  // Robust JSON Extraction
  const jsonMatch = jsonText.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
      jsonText = jsonMatch[0];
  } else {
      jsonText = jsonText.replace(/```json\s*/g, '').replace(/```/g, '').trim();
  }

  try {
    const result = JSON.parse(jsonText);
    
    // Validate Structure
    if (!result.scenes || !Array.isArray(result.scenes)) {
         throw new Error("AI response format invalid: missing 'scenes' array.");
    }

    result.assignedVoice = assignedVoice; 
    
    // Structure the prompts:
    // textPrompt: The text prompt returned by the AI (used for Image Gen)
    // imagePrompt: The Veo JSON manifest (used for Video Gen)
    result.scenes = result.scenes.map((s: any) => ({
        ...s,
        prompt: {
            textPrompt: s.prompt?.imagePrompt || s.visual_en, // Store the raw text prompt from AI
            imagePrompt: formatVeoManifest(s) // Store the Veo Manifest JSON
        }
    }));

    return result;
  } catch (e) {
    console.error("JSON Parse Error:", e, "Raw Text:", jsonText);
    throw new Error("无法解析 AI 返回的分析结果，请重试。");
  }
};

// 2. Image Generation (Standard) with Abort Support
export const generateImage = async (
  prompt: string, 
  aspectRatio: AspectRatio,
  resolution: ImageResolution,
  referenceImages: string[] = [],
  modelType: string = GEMINI_MODEL_IMAGE, // Use selected model, defaults to Pro
  cameraType: string = '', // New: specific camera
  signal?: AbortSignal
): Promise<string> => {
  const client = await getClient();
  
  if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
  }

  // If the prompt is the Veo JSON manifest (which it likely is now), we need to extract a text description
  // because the image generation model (Banana/Imagen) expects text, not JSON config.
  let textPrompt = prompt;
  if (prompt.trim().startsWith('{')) {
      try {
          const json = JSON.parse(prompt);
          const visual = json.veo_production_manifest?.timeline_script?.[0]?.elements?.visuals?.subject_action;
          const camera = json.veo_production_manifest?.timeline_script?.[0]?.elements?.camera?.primary_movement;
          const desc = json.veo_production_manifest?.description || json.veo_production_manifest?.shot_summary;
          
          // Construct a rich text prompt from JSON fields
          if (visual) {
              textPrompt = `${camera ? camera + ' shot of ' : ''}${visual}. ${desc || ''} photorealistic, 8k, cinematic lighting.`;
          }
      } catch (e) {
          // If parse fails, fallback to using raw string (maybe it wasn't JSON)
      }
  }

  // Append Camera details to the text prompt to match the user selection
  if (cameraType) {
      textPrompt = `${textPrompt}. Shot on ${cameraType}, realistic texture, high fidelity, authentic camera look.`;
  }

  const parts: any[] = [{ text: textPrompt }];
  
  referenceImages.slice(0, 5).forEach(ref => {
    parts.unshift({ inlineData: { mimeType: 'image/jpeg', data: ref } });
  });

  // Construct config. Note: imageSize is only supported by Pro models.
  const config: any = {
      imageConfig: { aspectRatio: aspectRatio as any }
  };
  
  // Only add imageSize if model is the Pro Image model
  if (modelType === GEMINI_MODEL_IMAGE) {
      config.imageConfig.imageSize = resolution as any;
  }

  try {
    const apiCall = withRetry<GenerateContentResponse>(() => client.models.generateContent({
        model: modelType, // Use user selected model
        contents: { parts },
        config
    }));

    let response: GenerateContentResponse;
    
    if (signal) {
         const abortPromise = new Promise<never>((_, reject) => {
            const onAbort = () => {
                signal.removeEventListener('abort', onAbort);
                reject(new DOMException('Aborted', 'AbortError'));
            };
            signal.addEventListener('abort', onAbort);
         });
         // Race the API call against the abort signal
         response = await Promise.race([apiCall, abortPromise]);
    } else {
         response = await apiCall;
    }

    return response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || "";
  } catch(error: any) {
      // Pass through AbortError
      if (error.name === 'AbortError') throw error;

      if (isQuotaError(error)) {
          // Fallback to Flash Image (does not support imageSize)
          // We don't implement full abort support on fallback for simplicity unless critical, but best effort:
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          
          console.warn("Primary image model quota exhausted or error, switching to fallback.");
          const response = await withRetry<GenerateContentResponse>(() => client.models.generateContent({
            model: GEMINI_MODEL_IMAGE_FALLBACK,
            contents: { parts },
            config: { imageConfig: { aspectRatio: aspectRatio as any } }
          }));
          return response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || "";
      }
      throw error;
  }
};

// 3. Audio Generation (TTS)
export const generateSpeech = async (
    text: string,
    voiceName: string = 'Kore'
): Promise<string> => {
    const client = await getClient();
    const validVoice = VOICE_OPTIONS.includes(voiceName) ? voiceName : 'Kore';
    const response = await withRetry<GenerateContentResponse>(() => client.models.generateContent({
        model: GEMINI_MODEL_TTS,
        contents: [{ parts: [{ text }] }],
        config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: validVoice } } },
        },
    }));
    const base64PCM = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64PCM) throw new Error("TTS 服务未返回音频数据。");
    return pcmToWav(base64PCM);
};

// 4. Regenerate Veo Prompt (Updated Logic for Speed)
export const regenerateVeoPrompt = async (scene: SceneDraft): Promise<string> => {
  const client = await getClient();

  // Use Flash model for speed when regenerating/updating prompt based on user edits
  const systemInstruction = `
  You are an expert prompt engineer. Convert the user's scene details into the "veo_production_manifest" JSON format (Version 4.0).
  
  Input:
  Visual: ${scene.visual}
  Action: ${scene.action}
  Camera: ${scene.camera}
  Dialogue: ${scene.dialogue}
  
  Output: Return ONLY the raw JSON string. Translate Chinese inputs to English.
  Structure: { "veo_production_manifest": { ... } }
  Mandates: Ensure consistency check mandates are included for 0s, 2s, 4s, 6s.
  Context: Ensure background description is included in visuals if not provided by user references.
  `;

  const response = await withRetry<GenerateContentResponse>(() => client.models.generateContent({
    model: GEMINI_MODEL_ANALYSIS_FALLBACK, // USE FLASH FOR SPEED
    contents: { parts: [{ text: "Generate JSON" }] },
    config: {
      systemInstruction,
      responseMimeType: "application/json"
    }
  }));

  let jsonText = response.text || '{}';
  jsonText = jsonText.replace(/```json\s*/g, '').replace(/```/g, '').trim();
  return jsonText;
};

// 5. Optimize Prompt (Consistency & Detail)
export const optimizePrompt = async (
  currentPrompt: string, 
  visualDescription: string, 
  masterPrompt?: string
): Promise<string> => {
  const client = await getClient();

  const systemInstruction = `
  You are an expert AI prompt engineer (Midjourney v6 & Veo style).
  
  Task: Optimize the user's image prompt.
  
  Context:
  - Visual Description: "${visualDescription}"
  - Current Prompt: "${currentPrompt}"
  ${masterPrompt ? `- Master Reference (MUST MATCH STYLE/CHARACTER): "${masterPrompt}"` : ''}
  
  Directives:
  1. If Master Reference exists, you MUST incorporate its core character/lighting/style tags to ensure consistency.
  2. Enhance with cinematic lighting, texture details (8k, photorealistic).
  3. Keep it concise but descriptive.
  4. ABSOLUTELY NO WAREHOUSES, FACTORIES, or INDUSTRIAL backgrounds unless specifically requested by the context. Default to clean, modern, high-end environments.
  5. Return ONLY the raw prompt string.
  `;

  try {
      const response = await withRetry<GenerateContentResponse>(() => client.models.generateContent({
        model: GEMINI_MODEL_ANALYSIS_FALLBACK,
        contents: { parts: [{ text: "Optimize prompt" }] },
        config: { systemInstruction }
      }));
      return response.text?.trim() || currentPrompt;
  } catch (e) {
      console.warn("Optimization failed", e);
      return currentPrompt;
  }
};