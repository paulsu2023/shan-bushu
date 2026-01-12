
import React, { useState, useRef } from 'react';
import { Play, Image as ImageIcon, Wand2, Copy, ChevronDown, ChevronUp, RefreshCw, ArrowRight, Maximize2, Mic, Pause, Download, Edit3, X, Check, FileJson, Lock, Zap, Sparkles, Video, Camera, Activity, FileText, Square, ChevronRight } from 'lucide-react';
import { StoryboardScene, VideoMode, AspectRatio, GeneratedAsset, ImageResolution } from '../types';
import { generateImage, generateSpeech, optimizePrompt, regenerateVeoPrompt } from '../services/geminiService';
import { AnalysisLoader } from './AnalysisLoader';

interface Props {
  scenes: StoryboardScene[];
  videoMode: VideoMode;
  aspectRatio: AspectRatio;
  resolution: ImageResolution;
  productImages: string[];
  modelImages: string[];
  backgroundImages: string[];
  assignedVoice: string;
  onUpdateScene: (id: string, updates: Partial<StoryboardScene>) => void;
  onPreview: (url: string, type: 'image' | 'audio') => void;
  productTitle: string;
  cameraType: string; // New
  modelType: string; // New
}

export const Storyboard: React.FC<Props> = ({ 
    scenes, videoMode, aspectRatio, resolution, productImages, modelImages, backgroundImages, assignedVoice,
    onUpdateScene, onPreview, productTitle, cameraType, modelType
}) => {
  const [expandedScene, setExpandedScene] = useState<string | null>(scenes[0]?.id || null);
  const [isGeneratingAll, setIsGeneratingAll] = useState(false);
  const [promptModal, setPromptModal] = useState<{ isOpen: boolean; content: string } | null>(null);
  
  // Track abort controllers for each scene and generation type
  const abortControllers = useRef<Map<string, AbortController>>(new Map());

  const toggleExpand = (id: string) => {
    setExpandedScene(expandedScene === id ? null : id);
  };

  const copyToClipboard = (text: string) => {
      navigator.clipboard.writeText(text);
  };

  // NEW: Generate All Subsequent Scenes based on Scene 1
  const handleGenerateRemaining = async () => {
      const scene1 = scenes[0];
      if (!scene1.startImage?.data) {
          alert("必须先生成【分镜 1】的画面，作为后续分镜的一致性基准。");
          setExpandedScene(scene1.id);
          return;
      }
      
      setIsGeneratingAll(true);

      // Iterate sequentially to prevent rate limits and ensure order
      for (let i = 1; i < scenes.length; i++) {
          const scene = scenes[i];
          // Scroll or expand visually? Maybe just expand the one being generated
          setExpandedScene(scene.id);
          
          // Generate Start Image
          await handleGenerateImage(scene, 'start', undefined, scene1.startImage.data); // Force injection of Scene 1
          
          if (videoMode === VideoMode.Intermediate) {
               await handleGenerateImage(scene, 'middle', undefined, scene1.startImage.data);
          }
          if (videoMode === VideoMode.StartEnd || videoMode === VideoMode.Intermediate) {
               await handleGenerateImage(scene, 'end', undefined, scene1.startImage.data);
          }
      }
      
      setIsGeneratingAll(false);
  };

  const handleStopGeneration = (sceneId: string, type: 'start' | 'end' | 'middle') => {
      const abortKey = `${sceneId}_${type}`;
      if (abortControllers.current.has(abortKey)) {
          abortControllers.current.get(abortKey)?.abort();
          abortControllers.current.delete(abortKey);
      }
  };

  const handleGenerateImage = async (
    scene: StoryboardScene, 
    type: 'start' | 'end' | 'middle', 
    customPrompt?: string,
    forcedReferenceImage?: string // From Scene 1
  ): Promise<string | undefined> => {
    
    // Safety Check: Consistency enforcement
    const sceneIndex = scenes.findIndex(s => s.id === scene.id);
    if (sceneIndex > 0 && !forcedReferenceImage && !scenes[0].startImage?.data) {
        alert("请先生成【分镜 1】。后续分镜需要基于分镜1保持角色一致性。");
        return;
    }

    // Cancel existing if any
    const abortKey = `${scene.id}_${type}`;
    if (abortControllers.current.has(abortKey)) {
        abortControllers.current.get(abortKey)?.abort();
    }
    const controller = new AbortController();
    abortControllers.current.set(abortKey, controller);

    const loadingUpdate = {
        isGeneratingStart: type === 'start' ? true : scene.isGeneratingStart,
        isGeneratingMiddle: type === 'middle' ? true : scene.isGeneratingMiddle,
        isGeneratingEnd: type === 'end' ? true : scene.isGeneratingEnd,
        error: undefined
    };
    onUpdateScene(scene.id, loadingUpdate);

    try {
      // Use the specific Text-to-Image prompt if available, otherwise fall back to the main imagePrompt (which might be JSON)
      let prompt = customPrompt || scene.prompt.textPrompt || scene.prompt.imagePrompt;
      let referenceImages: string[] = [];

      // Priority 0: Consistency Anchor (Scene 1)
      // If we are Scene > 0, we MUST use Scene 1 as the primary reference
      const scene1Ref = forcedReferenceImage || (sceneIndex > 0 ? scenes[0].startImage?.data : null);
      if (scene1Ref) {
          referenceImages.push(scene1Ref);
      }

      // Priority 1: User Uploaded Custom References
      if (modelImages && modelImages.length > 0) referenceImages.push(...modelImages);
      if (backgroundImages && backgroundImages.length > 0) referenceImages.push(...backgroundImages);
      
      // Priority 2: Product Images (Only if we don't have too many refs already)
      if (referenceImages.length < 3 && productImages && productImages.length > 0) {
          referenceImages.push(...productImages.slice(0, 2)); 
      }
      
      // LOGIC: Intermediate frame handling
      if (type === 'middle') {
        const startImg = scene.startImage?.data;
        if (startImg) referenceImages.unshift(startImg); // Prioritize own start frame for flow
      } 
      else if (type === 'end') {
          const startImg = scene.startImage?.data;
          if (startImg) referenceImages.unshift(startImg);
      }

      let targetResolution = resolution;
      // Mid frames can be lower res for speed if intermediate mode
      if (videoMode === VideoMode.Intermediate && type === 'middle') {
          targetResolution = ImageResolution.Res_1K;
      }

      // PASS NEW PARAMETERS: modelType and cameraType
      const base64 = await generateImage(
          prompt, 
          aspectRatio, 
          targetResolution, 
          referenceImages, 
          modelType, 
          cameraType, 
          controller.signal
      );
      
      const asset: GeneratedAsset = {
        type: 'image',
        url: `data:image/jpeg;base64,${base64}`,
        mimeType: 'image/jpeg',
        data: base64
      };

      if (type === 'start') onUpdateScene(scene.id, { startImage: asset });
      else if (type === 'end') onUpdateScene(scene.id, { endImage: asset });
      else if (type === 'middle') onUpdateScene(scene.id, { middleImage: asset });

      return base64;
    } catch (e: any) {
      if (e.name === 'AbortError') {
          console.log(`Generation for scene ${scene.id} ${type} stopped by user.`);
          // No error message needed for user stop
      } else {
          onUpdateScene(scene.id, { error: `生成失败: ${e.message}` });
      }
      return undefined;
    } finally {
       abortControllers.current.delete(abortKey);
       const finalUpdate: any = {};
       if(type === 'start') finalUpdate.isGeneratingStart = false;
       if(type === 'middle') finalUpdate.isGeneratingMiddle = false;
       if(type === 'end') finalUpdate.isGeneratingEnd = false;
       onUpdateScene(scene.id, finalUpdate);
    }
  };

  const handleGenerateAudio = async (scene: StoryboardScene) => {
    if (!scene.dialogue) return;
    onUpdateScene(scene.id, { isGeneratingAudio: true, error: undefined });
    try {
        const base64 = await generateSpeech(scene.dialogue, assignedVoice);
        const asset: GeneratedAsset = {
            type: 'audio',
            url: `data:audio/wav;base64,${base64}`,
            mimeType: 'audio/wav',
            data: base64
        };
        onUpdateScene(scene.id, { audio: asset });
    } catch (e) {
        onUpdateScene(scene.id, { error: `语音失败: ${(e as Error).message}` });
    } finally {
        onUpdateScene(scene.id, { isGeneratingAudio: false });
    }
  };

  const handleRegenerateVeo = async (scene: StoryboardScene) => {
      onUpdateScene(scene.id, { isRegeneratingVeo: true });
      try {
          const newJson = await regenerateVeoPrompt(scene);
          onUpdateScene(scene.id, { prompt: { ...scene.prompt, imagePrompt: newJson } });
      } catch (e) {
          console.error("Veo prompt regeneration failed", e);
      } finally {
          onUpdateScene(scene.id, { isRegeneratingVeo: false });
      }
  }

  const handleOptimizePrompt = async (scene: StoryboardScene) => {
      onUpdateScene(scene.id, { isUpdatingPrompt: true });
      try {
          // CONSISTENCY LOGIC:
          // If this is Scene 2+, we MUST pass Scene 1's prompt as the "Master"
          const sceneIndex = scenes.findIndex(s => s.id === scene.id);
          const masterPrompt = sceneIndex > 0 ? (scenes[0].prompt.textPrompt || scenes[0].prompt.imagePrompt) : undefined;
          
          // Optimize the TEXT prompt (not the Veo JSON)
          const promptToOptimize = scene.prompt.textPrompt || scene.visual_en;
          const newPrompt = await optimizePrompt(promptToOptimize, scene.visual_en || scene.visual, masterPrompt);
          
          onUpdateScene(scene.id, { prompt: { ...scene.prompt, textPrompt: newPrompt } });
      } catch (e) {
          console.error("Prompt optimization failed", e);
      } finally {
          onUpdateScene(scene.id, { isUpdatingPrompt: false });
      }
  }

  const updatePrompt = (id: string, value: string) => {
      const scene = scenes.find(s => s.id === id);
      if (scene) {
          // Update the Veo JSON Prompt
          onUpdateScene(id, { prompt: { ...scene.prompt, imagePrompt: value } });
      }
  }

  return (
    <div className="space-y-6 relative">
      
      {/* Toolbar */}
      <div className="flex items-center justify-between mb-4 sticky top-24 z-30 bg-dark-950/80 p-2 rounded-lg backdrop-blur border border-slate-800 shadow-lg">
           <div className="flex items-center gap-3">
               <button 
                  onClick={handleGenerateRemaining}
                  disabled={isGeneratingAll || !scenes[0]?.startImage}
                  className={`px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-all ${isGeneratingAll || !scenes[0]?.startImage ? 'bg-slate-800 text-slate-500 cursor-not-allowed' : 'bg-brand-600 text-white hover:bg-brand-500 shadow-lg shadow-brand-900/50'}`}
               >
                   <Zap size={14} className={isGeneratingAll ? 'animate-pulse' : ''} />
                   {isGeneratingAll ? '正在依序生成...' : '基于分镜1生成剩余全部'}
               </button>
               {!scenes[0]?.startImage && (
                   <span className="text-[10px] text-orange-400 flex items-center gap-1">
                       <Lock size={10} /> 需先生成分镜1
                   </span>
               )}
           </div>
           
           <div className="flex items-center gap-3">
                {/* Voice Badge */}
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 flex items-center gap-2">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Voice</span>
                    <span className="text-[10px] text-purple-400 font-mono flex items-center gap-1">
                        <Mic size={10} /> {assignedVoice} (Locked)
                    </span>
                </div>

                {/* Resolution Badge */}
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-1.5 flex items-center gap-2">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Res</span>
                    <span className="text-[10px] text-brand-400 font-mono">
                            {resolution}
                    </span>
                </div>
           </div>
      </div>

      {scenes.map((scene, index) => {
        const isScene1 = index === 0;
        const isLocked = !isScene1 && !scenes[0].startImage;

        return (
            <div key={scene.id} className={`rounded-xl border transition-all shadow-lg ${isLocked ? 'bg-slate-900/30 border-slate-800 opacity-70' : 'bg-slate-900 border-slate-700 hover:border-slate-600'}`}>
            {/* Header */}
            <div className="p-4 flex items-center justify-between border-b border-slate-800 cursor-pointer" onClick={() => toggleExpand(scene.id)}>
                <div className="flex items-center gap-4">
                <span className={`text-xs font-bold px-2 py-1 rounded shadow ${isScene1 ? 'bg-brand-600 text-white shadow-brand-500/20' : 'bg-slate-700 text-slate-300'}`}>
                    分镜 {index + 1} {isScene1 && <span className="ml-1 text-[10px] bg-white/20 px-1 rounded">MASTER</span>}
                </span>
                <div className="flex flex-col">
                    <h3 className="font-semibold text-slate-200 truncate max-w-md">{scene.visual || '未命名分镜'}</h3>
                    <span className="text-xs text-slate-500 truncate max-w-md">{scene.action}</span>
                </div>
                </div>
                <div className="flex items-center gap-2">
                    {isLocked && <Lock size={16} className="text-slate-600" />}
                    <button className="text-slate-400 hover:text-white transition-transform duration-200" style={{ transform: expandedScene === scene.id ? 'rotate(180deg)' : 'rotate(0deg)' }}>
                        <ChevronDown />
                    </button>
                </div>
            </div>

            {/* Expanded Content */}
            <div className={`border-t border-slate-700/50 bg-slate-950/30 ${expandedScene === scene.id ? 'block' : 'hidden'}`}>
                <div className="p-6 grid grid-cols-1 xl:grid-cols-12 gap-6">
                
                {/* Left: Script & Prompts (5 cols - Increased width for prompt) */}
                <div className="xl:col-span-5 space-y-5">
                    
                    {/* Visual / Action / Camera Inputs */}
                    <div className="space-y-3">
                        {/* Visual */}
                        <div className="space-y-1">
                            <label className="text-[10px] uppercase text-brand-400 font-bold tracking-wider flex items-center gap-1">
                                <ImageIcon size={10} /> 画面内容 (Visual)
                            </label>
                            <textarea 
                                value={scene.visual}
                                onChange={(e) => onUpdateScene(scene.id, { visual: e.target.value })}
                                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm text-slate-300 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 transition-all"
                                rows={2}
                            />
                        </div>

                         {/* Action - ADDED BACK */}
                        <div className="space-y-1">
                            <label className="text-[10px] uppercase text-brand-400 font-bold tracking-wider flex items-center gap-1">
                                <Activity size={10} /> 动作 (Action)
                            </label>
                            <input 
                                value={scene.action}
                                onChange={(e) => onUpdateScene(scene.id, { action: e.target.value })}
                                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm text-slate-300 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 transition-all"
                            />
                        </div>

                        {/* Camera - ADDED BACK */}
                         <div className="space-y-1">
                            <label className="text-[10px] uppercase text-brand-400 font-bold tracking-wider flex items-center gap-1">
                                <Camera size={10} /> 运镜 (Camera)
                            </label>
                            <input 
                                value={scene.camera}
                                onChange={(e) => onUpdateScene(scene.id, { camera: e.target.value })}
                                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm text-slate-300 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 transition-all"
                            />
                        </div>

                        {/* Text-to-Image Prompt Display (Collapsible) */}
                        <div className="space-y-1 pt-4 border-t border-slate-800/50 mt-2">
                            <div 
                                className="flex items-center justify-between mb-1 cursor-pointer hover:bg-slate-800/30 p-1 rounded transition-colors group"
                                onClick={() => onUpdateScene(scene.id, { isImagePromptOpen: !scene.isImagePromptOpen })}
                            >
                                <label className="text-[10px] uppercase text-sky-400 font-bold tracking-wider flex items-center gap-1 cursor-pointer select-none">
                                    <ChevronRight size={12} className={`transition-transform duration-200 ${scene.isImagePromptOpen ? 'rotate-90' : ''}`} />
                                    <Sparkles size={10} /> 文生图提示词 (Image Prompt)
                                </label>
                                <div className="flex items-center gap-2">
                                    <button 
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            copyToClipboard(scene.prompt.textPrompt || scene.visual_en);
                                        }}
                                        className="text-[10px] bg-sky-600/20 hover:bg-sky-500 text-sky-400 hover:text-white px-2 py-1 rounded transition-colors flex items-center gap-1 border border-sky-500/20 opacity-80 group-hover:opacity-100"
                                        title="复制文本提示词"
                                    >
                                        <Copy size={10} />
                                    </button>
                                </div>
                            </div>
                            
                            {scene.isImagePromptOpen && (
                                <div className="relative group animate-in slide-in-from-top-1 fade-in duration-200">
                                    <textarea 
                                        readOnly
                                        value={scene.prompt.textPrompt || scene.visual_en || ''}
                                        className="w-full bg-slate-950 border border-sky-900/30 rounded p-2 text-xs text-sky-100/70 focus:outline-none custom-scrollbar font-mono leading-relaxed"
                                        rows={4}
                                    />
                                </div>
                            )}
                        </div>

                        {/* Veo Prompt Editor (Updated with Regenerate) */}
                        <div className="space-y-1 pt-2 opacity-90 hover:opacity-100 transition-opacity">
                            <div className="flex items-center justify-between mb-1">
                                <label className="text-[10px] uppercase text-purple-400 font-bold tracking-wider flex items-center gap-1">
                                    <Video size={10} /> 视频生成 Manifest (Veo JSON)
                                </label>
                                <div className="flex items-center gap-2">
                                    <button 
                                        onClick={() => handleRegenerateVeo(scene)}
                                        disabled={scene.isRegeneratingVeo}
                                        className={`text-[10px] bg-purple-600/20 hover:bg-purple-500 text-purple-400 hover:text-white px-2 py-1 rounded transition-colors flex items-center gap-1 border border-purple-500/20 ${scene.isRegeneratingVeo ? 'opacity-50 cursor-wait' : ''}`}
                                        title="根据当前画面/动作/运镜设定重新生成JSON"
                                    >
                                        <RefreshCw size={10} className={scene.isRegeneratingVeo ? 'animate-spin' : ''} />
                                        {scene.isRegeneratingVeo ? '生成中...' : '重生成'}
                                    </button>
                                    <button 
                                        onClick={() => copyToClipboard(scene.prompt.imagePrompt)}
                                        className="text-[10px] bg-purple-600/20 hover:bg-purple-500 text-purple-400 hover:text-white px-2 py-1 rounded transition-colors flex items-center gap-1 border border-purple-500/20"
                                    >
                                        <Copy size={10} /> 一键复制
                                    </button>
                                </div>
                            </div>
                            <div className="relative">
                                <textarea 
                                    value={scene.prompt.imagePrompt}
                                    onChange={(e) => updatePrompt(scene.id, e.target.value)}
                                    className="w-full bg-black/30 border border-purple-900/30 rounded p-2 text-[10px] text-purple-300 font-mono focus:border-purple-500 focus:outline-none leading-tight shadow-inner"
                                    rows={4}
                                    placeholder="等待生成 Veo Manifest..."
                                />
                            </div>
                        </div>

                        {/* Dialogue */}
                        <div className="grid grid-cols-1 gap-2 pt-2 border-t border-slate-800/50">
                            {/* Chinese Dialogue */}
                            <div className="space-y-1">
                                <label className="text-[10px] uppercase text-slate-500 font-bold tracking-wider">中文大意 (Chinese)</label>
                                <input 
                                value={scene.dialogue_cn || ''}
                                onChange={(e) => onUpdateScene(scene.id, { dialogue_cn: e.target.value })}
                                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm text-slate-400 focus:border-slate-500 focus:outline-none"
                                placeholder="等待生成..."
                                />
                            </div>
                            
                            {/* Target Language Dialogue */}
                            <div className="space-y-1">
                                <label className="text-[10px] uppercase text-brand-400 font-bold tracking-wider">配音台词 ({assignedVoice})</label>
                                <input 
                                value={scene.dialogue}
                                onChange={(e) => onUpdateScene(scene.id, { dialogue: e.target.value })}
                                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm text-slate-300 focus:border-brand-500 focus:outline-none font-medium"
                                />
                            </div>
                        </div>
                    </div>
                </div>

                {/* Right: Asset Generation (7 cols) */}
                <div className="xl:col-span-7">
                    <div className="flex flex-col gap-6 h-full">
                        
                        {/* Visual Asset Flow */}
                        <div className="flex gap-4 overflow-x-auto pb-4 items-start custom-scrollbar">
                            {/* Start Frame */}
                            <AssetCard 
                                label="首帧图" 
                                asset={scene.startImage} 
                                loading={scene.isGeneratingStart} 
                                onGen={() => handleGenerateImage(scene, 'start')} 
                                onStop={() => handleStopGeneration(scene.id, 'start')}
                                onPreview={onPreview}
                                onViewPrompt={() => setPromptModal({ isOpen: true, content: scene.prompt.textPrompt || scene.visual_en })}
                                icon={<ImageIcon size={14} />}
                                disabled={isLocked}
                                title={productTitle}
                                sceneIndex={index + 1}
                                type="start"
                            />
                            
                            {(videoMode === VideoMode.StartEnd || videoMode === VideoMode.Intermediate) && (
                                <div className="mt-20 text-slate-700 hidden md:block"><ArrowRight size={16} /></div>
                            )}

                            {/* Middle Frame */}
                            {videoMode === VideoMode.Intermediate && (
                                <>
                                    <AssetCard 
                                        label="分镜草稿" 
                                        asset={scene.middleImage} 
                                        loading={scene.isGeneratingMiddle} 
                                        onGen={() => handleGenerateImage(scene, 'middle')} 
                                        onStop={() => handleStopGeneration(scene.id, 'middle')}
                                        onPreview={onPreview}
                                        onViewPrompt={() => setPromptModal({ isOpen: true, content: scene.prompt.textPrompt || scene.visual_en })}
                                        icon={<Wand2 size={14} />}
                                        highlight
                                        disabled={isLocked}
                                        title={productTitle}
                                        sceneIndex={index + 1}
                                        type="draft"
                                    />
                                    <div className="mt-20 text-slate-700 hidden md:block"><ArrowRight size={16} /></div>
                                </>
                            )}

                            {/* End Frame */}
                            {(videoMode === VideoMode.StartEnd || videoMode === VideoMode.Intermediate) && (
                                <>
                                    <AssetCard 
                                        label="尾帧图" 
                                        asset={scene.endImage} 
                                        loading={scene.isGeneratingEnd} 
                                        onGen={() => handleGenerateImage(scene, 'end')} 
                                        onStop={() => handleStopGeneration(scene.id, 'end')}
                                        onPreview={onPreview}
                                        onViewPrompt={() => setPromptModal({ isOpen: true, content: scene.prompt.textPrompt || scene.visual_en })}
                                        icon={<ImageIcon size={14} />}
                                        disabled={isLocked}
                                        title={productTitle}
                                        sceneIndex={index + 1}
                                        type="end"
                                    />
                                </>
                            )}
                        </div>

                        {/* Audio Section */}
                        <div className="mt-auto bg-slate-900/80 p-3 rounded-lg border border-slate-800 flex items-center gap-4">
                            <div className="w-8 h-8 rounded-full bg-slate-800 flex items-center justify-center text-slate-400">
                                <Mic size={16} />
                            </div>
                            <div className="flex-1">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">配音 ({assignedVoice})</span>
                                    {scene.audio && <a href={scene.audio.url} download={`${productTitle || 'Scene'}_Scene${index+1}_Audio.wav`}><Download size={12} className="text-slate-500 hover:text-white"/></a>}
                                </div>
                                {scene.audio ? (
                                    <div className="flex items-center gap-3 mt-1">
                                        <AudioPlayer url={scene.audio.url} />
                                        <button onClick={() => handleGenerateAudio(scene)} className="text-[10px] text-slate-400 underline hover:text-white">重生成</button>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-2 mt-1">
                                        <button 
                                            disabled={!scene.dialogue || scene.isGeneratingAudio}
                                            onClick={() => handleGenerateAudio(scene)}
                                            className="text-xs bg-slate-800 hover:bg-slate-700 px-3 py-1 rounded text-slate-300 transition-colors disabled:opacity-50 border border-slate-700"
                                        >
                                            {scene.isGeneratingAudio ? '生成中...' : '生成语音'}
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>

                    </div>
                    {scene.error && (
                        <div className="mt-3 text-red-400 text-xs bg-red-900/20 p-2 rounded border border-red-900/50 flex items-center gap-2">
                        <div className="w-1.5 h-1.5 rounded-full bg-red-500"></div>
                        {scene.error}
                        </div>
                    )}
                </div>
                </div>
            </div>
            </div>
        );
      })}

      {/* Prompt Modal - Kept for Asset Card View Button if needed, but text is now inline */}
      {promptModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={() => setPromptModal(null)}>
              <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 w-full max-w-lg shadow-2xl relative" onClick={e => e.stopPropagation()}>
                  <button onClick={() => setPromptModal(null)} className="absolute top-4 right-4 text-slate-500 hover:text-white">
                      <X size={20} />
                  </button>
                  <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                      <Sparkles className="text-brand-500" size={18} /> 文生图提示词 (Text-to-Image)
                  </h3>
                  <div className="bg-slate-950 p-4 rounded-lg border border-slate-800 mb-4 max-h-[60vh] overflow-y-auto">
                      <p className="text-sm text-slate-300 font-mono whitespace-pre-wrap leading-relaxed">
                          {promptModal.content}
                      </p>
                  </div>
                  <button 
                      onClick={() => {
                          copyToClipboard(promptModal.content);
                          setPromptModal(null);
                      }}
                      className="w-full py-3 bg-brand-600 hover:bg-brand-500 text-white font-bold rounded-xl flex items-center justify-center gap-2 transition-colors shadow-lg"
                  >
                      <Copy size={18} /> 一键复制提示词
                  </button>
              </div>
          </div>
      )}

    </div>
  );
};

const AudioPlayer = ({ url }: { url: string }) => {
    const audioRef = useRef<HTMLAudioElement>(null);
    const [playing, setPlaying] = useState(false);

    const toggle = () => {
        if (!audioRef.current) return;
        if (playing) {
            audioRef.current.pause();
        } else {
            audioRef.current.play();
        }
        setPlaying(!playing);
    };

    return (
        <div className="flex items-center gap-2">
            <audio 
                ref={audioRef} 
                src={url} 
                onEnded={() => setPlaying(false)} 
                className="hidden"
            />
            <button 
                onClick={toggle}
                className="w-8 h-8 rounded-full bg-brand-600 text-white flex items-center justify-center hover:bg-brand-500 transition-colors"
            >
                {playing ? <Pause size={14} fill="white" /> : <Play size={14} fill="white" />}
            </button>
            <span className="text-xs text-brand-400 font-mono">WAV</span>
        </div>
    )
}

const AssetCard = ({ label, asset, loading, onGen, onStop, onPreview, onViewPrompt, icon, highlight, disabled, title, sceneIndex, type }: any) => {
    // Generate filename: Skirt_Time_Scene1(Start).jpg
    const date = new Date();
    const timeStr = `${date.getHours().toString().padStart(2,'0')}${date.getMinutes().toString().padStart(2,'0')}`;
    const safeTitle = title ? title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5-_]/g, '').slice(0, 15) : 'Product';
    const labelSuffix = type === 'start' ? 'Start' : type === 'end' ? 'End' : 'Draft';
    // e.g. Skirt_1430_Scene1_Start.jpg
    const filename = `${safeTitle}_${timeStr}_Scene${sceneIndex}_${labelSuffix}.jpg`;

    return (
        <div className={`w-40 flex-shrink-0 space-y-2 ${disabled ? 'opacity-40 grayscale pointer-events-none' : ''}`}>
            <div className={`aspect-[9/16] bg-black/40 rounded-lg border ${highlight ? 'border-brand-500/50' : 'border-slate-800'} flex items-center justify-center relative overflow-hidden group shadow-md`}>
            {loading ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center z-20">
                    <AnalysisLoader mode="generation" variant="contained" />
                    <button 
                        onClick={(e) => { e.stopPropagation(); onStop && onStop(); }}
                        className="mt-8 px-3 py-1 bg-red-600/90 hover:bg-red-500 text-white text-[10px] rounded-full flex items-center gap-1 shadow-lg backdrop-blur-sm transition-all hover:scale-105 z-30"
                    >
                        <Square size={8} fill="currentColor" /> 停止生成
                    </button>
                </div>
            ) : (
                asset ? (
                    <>
                    <img src={asset.url} className="w-full h-full object-cover" />
                    
                    <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                        <button onClick={() => onPreview(asset.url, 'image')} className="p-1.5 bg-brand-600 rounded-full text-white hover:text-white transform hover:scale-110 transition-transform shadow-lg">
                        <Maximize2 size={14} />
                        </button>
                        <a 
                            href={asset.url} 
                            download={filename}
                            onClick={(e) => e.stopPropagation()}
                            className="p-1.5 bg-slate-600 rounded-full text-white hover:text-white transform hover:scale-110 transition-transform shadow-lg"
                            title={`Download: ${filename}`}
                        >
                        <Download size={14} />
                        </a>
                    </div>
                    </>
                ) : (
                    <>
                        {!loading && <span className="text-[10px] text-slate-600 text-center px-2 uppercase font-medium">{label}</span>}
                        
                        {/* View Prompt Button on Empty State */}
                        {!loading && onViewPrompt && (
                            <div className="absolute top-2 right-2">
                                <button 
                                    onClick={(e) => { e.stopPropagation(); onViewPrompt(); }}
                                    className="p-1.5 bg-slate-800/80 hover:bg-brand-600 text-slate-400 hover:text-white rounded-md transition-colors border border-slate-700 hover:border-brand-500"
                                    title="查看文生图提示词"
                                >
                                    <FileText size={12} />
                                </button>
                            </div>
                        )}
                    </>
                )
            )}

            {/* View Prompt Button on Generated State (Hover) */}
            {asset && !loading && onViewPrompt && (
                <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity z-10">
                    <button 
                            onClick={(e) => { e.stopPropagation(); onViewPrompt(); }}
                            className="p-1.5 bg-black/60 hover:bg-brand-600 text-white rounded-md transition-colors border border-white/20 backdrop-blur-sm"
                            title="查看文生图提示词"
                        >
                            <FileText size={12} />
                        </button>
                </div>
            )}

            </div>
            
            <button 
                disabled={loading || disabled}
                onClick={onGen}
                className={`w-full py-2 text-[10px] font-bold uppercase tracking-wider rounded flex items-center justify-center gap-2 transition-all shadow-sm ${asset ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-brand-600/10 hover:bg-brand-600/20 text-brand-400 border border-brand-500/20'} ${disabled ? 'cursor-not-allowed' : ''}`}
            >
                {asset ? <RefreshCw size={10} /> : icon}
                {asset ? '重生成' : '生成画面'}
            </button>
        </div>
    );
};