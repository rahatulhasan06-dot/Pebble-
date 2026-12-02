'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Volume2,
  Mic,
  Users,
  FileAudio,
  Play,
  Pause,
  Download,
  Plus,
  Trash2,
  Sparkles,
  Upload,
  AlertCircle,
  Sliders,
  FileText,
  Square,
} from 'lucide-react';
import {
  UserModelProfile,
  DecryptedSecretBundle,
  PROXY_ALLOWED_HOSTS,
  ModelModality,
} from '@/lib/types';
import {
  executeByokChatCompletion,
  relayJsonFetch,
} from '@/lib/api-adapters';
import { createSafeMediaBlobUrl } from '@/lib/phase2-security';
import { SanitizedMarkdownRenderer } from '@/lib/markdown-sanitizer';
import {
  WorkspaceCompatibilityGuard,
  doesModelSupportWorkspace,
} from './WorkspaceCompatibilityGuard';
import {
  guardedFetch,
  sanitizeErrorMessage,
} from '@/lib/phase3-error-interceptor';
import {
  persistMediaBlobAssetToIndexedDb,
  loadMediaBlobAssetsFromIndexedDb,
} from '@/lib/indexeddb-manager';
import {
  Skeleton,
  SkeletonRegion,
} from '@/components/skeletons/SkeletonPrimitives';
import { ensureAiConsent } from '@/lib/ai-consent';
import { ReportFlagButton } from '@/components/ReportContentDialog';
import { AnimatePresence, motion } from 'motion/react';
import {
  M3RippleButton,
  M3SegmentedGroup,
  M3WavyProgress,
  M3Select,
  M3Slider,
} from '@/components/m3/M3ExpressivePrimitives';
import { M3_SPRINGS } from '@/lib/m3-motion';

export type VoiceMode = 'single-tts' | 'multi-speaker' | 'audio-inspect';

export type VoicePersona =
  | 'Warm Narrator'
  | 'Studio Host'
  | 'Calm Educator'
  | 'Executive Presenter'
  | 'Conversational';

export type SpeakingEmotion =
  | 'Warm & Inviting'
  | 'Authoritative'
  | 'Upbeat & Energetic'
  | 'Documentary Calm';

export interface DialogueTurn {
  id: string;
  speaker: 'Host' | 'Guest';
  persona: VoicePersona;
  line: string;
}

export interface GeneratedAudioTrack {
  id: string;
  title: string;
  mode: VoiceMode;
  scriptText: string;
  persona: VoicePersona;
  emotion: SpeakingEmotion;
  pace: number;
  audioObjectUrl: string;
  mimeType: string;
  durationSeconds: number;
  waveformHeights: number[];
  modelCustomName: string;
  providerBadge: 'Gemini Native TTS (PCM→WAV)' | 'OpenAI TTS (MP3)';
  createdAt: number;
}

const PERSONAS: VoicePersona[] = [
  'Warm Narrator',
  'Studio Host',
  'Calm Educator',
  'Executive Presenter',
  'Conversational',
];

const EMOTIONS: SpeakingEmotion[] = [
  'Warm & Inviting',
  'Authoritative',
  'Upbeat & Energetic',
  'Documentary Calm',
];

/**
 * Official Gemini prebuilt TTS voice mapping.
 */
const GEMINI_VOICE_MAP: Record<VoicePersona, string> = {
  'Warm Narrator': 'Kore',
  'Studio Host': 'Puck',
  'Calm Educator': 'Aoede',
  'Executive Presenter': 'Charon',
  Conversational: 'Fenrir',
};

/**
 * Official OpenAI TTS voice mapping.
 */
const OPENAI_VOICE_MAP: Record<VoicePersona, string> = {
  'Warm Narrator': 'alloy',
  'Studio Host': 'nova',
  'Calm Educator': 'shimmer',
  'Executive Presenter': 'onyx',
  Conversational: 'echo',
};

export function VoiceGenWorkspace({
  profiles,
  allProfiles,
  activeProfile,
  unlockedSecretsMap,
  initialPromptHandoff,
  onClearPromptHandoff,
  onSelectActiveModel,
  onSelectModel,
  onOpenModelsManager,
  onOpenModelsManagerWithModality,
}: {
  profiles?: UserModelProfile[];
  allProfiles?: UserModelProfile[];
  activeProfile: UserModelProfile | null;
  unlockedSecretsMap: Record<string, DecryptedSecretBundle>;
  initialPromptHandoff?: string | null;
  onClearPromptHandoff?: () => void;
  onSelectActiveModel?: (modelId: string) => void;
  onSelectModel?: (modelId: string) => void;
  onOpenModelsManager: (presetModality?: ModelModality) => void;
  onOpenModelsManagerWithModality?: (modality: ModelModality) => void;
}) {
  const effectiveProfiles = allProfiles || profiles || [];
  const handleSelectModel = (id: string) => {
    onSelectActiveModel?.(id);
    onSelectModel?.(id);
  };
  const handleOpenModels = (presetModality?: ModelModality) => {
    if (presetModality && onOpenModelsManagerWithModality) {
      onOpenModelsManagerWithModality(presetModality);
    } else {
      onOpenModelsManager(presetModality);
    }
  };
  const [mode, setMode] = useState<VoiceMode>('single-tts');
  const [persona, setPersona] = useState<VoicePersona>('Warm Narrator');
  const [emotion, setEmotion] = useState<SpeakingEmotion>('Warm & Inviting');
  const [pace, setPace] = useState<number>(1.0);
  const [pronunciationNotes, setPronunciationNotes] = useState(
    'Pebble -> PEB-uhl; BYOK -> Bring Your Own Key'
  );

  // Mode 1: Single-Speaker Script
  const [scriptInput, setScriptInput] = useState(
    'Welcome to Pebble Studio. Connect your own API keys locally with hardware-backed browser encryption, and synthesize genuine model audio with full control over persona, tone, and cadence.'
  );

  // Mode 2: Multi-Speaker Dialogue Builder (Max 2 distinct speakers: Host & Guest)
  const [dialogueTurns, setDialogueTurns] = useState<DialogueTurn[]>([
    {
      id: 'turn-1',
      speaker: 'Host',
      persona: 'Studio Host',
      line: 'Today we are exploring why local-first encrypted API vaults matter for creative teams.',
    },
    {
      id: 'turn-2',
      speaker: 'Guest',
      persona: 'Calm Educator',
      line: 'Exactly. When keys stay inside Web Crypto AES-GCM in your browser, you get full sovereignty over every model call.',
    },
  ]);

  // Mode 3: Multimodal Audio Inspection
  const [uploadedAudio, setUploadedAudio] = useState<{
    name: string;
    mimeType: string;
    base64Data: string;
    objectUrl: string;
  } | null>(null);
  const [inspectInstruction, setInspectInstruction] = useState(
    'Transcribe this audio clip, summarize key takeaways, and provide pacing & vocal delivery coaching notes.'
  );
  const [inspectionResultMarkdown, setInspectionResultMarkdown] = useState('');

  // Generation & Audio Player State (Real model audio only)
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [isGeneratingScriptOnly, setIsGeneratingScriptOnly] = useState(false);
  const [scriptOnlyMarkdown, setScriptOnlyMarkdown] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tracks, setTracks] = useState<GeneratedAudioTrack[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);

  // Live Browser Voice Preview State (never produces a downloadable file)
  const [isBrowserPreviewSpeaking, setIsBrowserPreviewSpeaking] =
    useState(false);

  // Assisted Studio Mode state (local preview only: never enters tracks or IndexedDB)
  const [assistedStudioMode, setAssistedStudioMode] = useState(false);
  const [assistedVoicePreview, setAssistedVoicePreview] = useState<{
    scriptText: string;
    persona: VoicePersona;
    emotion: SpeakingEmotion;
    pace: number;
    createdAt: number;
  } | null>(null);

  // Player playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 1.25 | 1.5>(1);

  useEffect(() => {
    if (initialPromptHandoff && initialPromptHandoff.trim()) {
      setScriptInput(initialPromptHandoff.trim());
      onClearPromptHandoff?.();
    }
  }, [initialPromptHandoff, onClearPromptHandoff]);

  const activeSecret = activeProfile
    ? unlockedSecretsMap[activeProfile.id]
    : undefined;

  const isGeminiTtsModel = useMemo(() => {
    if (!activeProfile) return false;
    return (
      activeProfile.provider === 'gemini' &&
      (activeProfile.modelId.toLowerCase().includes('tts') ||
        activeProfile.modalityOverrides?.includes('voice'))
    );
  }, [activeProfile]);

  const isOpenAiTtsModel = useMemo(() => {
    if (!activeProfile) return false;
    return (
      activeProfile.provider === 'openai' &&
      (activeProfile.modelId.toLowerCase().includes('tts') ||
        activeProfile.endpointUrl.toLowerCase().includes('/audio/speech') ||
        activeProfile.modalityOverrides?.includes('voice'))
    );
  }, [activeProfile]);

  const canModelProduceSpeech =
    isGeminiTtsModel ||
    isOpenAiTtsModel ||
    doesModelSupportWorkspace(activeProfile, 'voice_gen');

  useEffect(() => {
    if (canModelProduceSpeech) {
      setAssistedStudioMode(false);
    }
  }, [canModelProduceSpeech, activeProfile?.id]);

  // Hydrate persisted real audio Blobs from IndexedDB on workspace open
  useEffect(() => {
    let mounted = true;
    loadMediaBlobAssetsFromIndexedDb('voice_gen')
      .then((records) => {
        if (!mounted || records.length === 0) return;
        const hydrated: GeneratedAudioTrack[] = [];
        for (const rec of records) {
          const effectiveBlob = rec.blob || rec.blobData;
          if (effectiveBlob instanceof Blob) {
            const url = URL.createObjectURL(effectiveBlob);
            objectUrlsRef.current.push(url);
            const meta = rec.metadata || {};
            const modelName =
              meta.modelLabel || (rec as any).modelLabel || rec.title || 'Model';
            const waveformBars = Array.from({ length: 42 }, (_, idx) => {
              const seed =
                (rec.prompt.charCodeAt(idx % Math.max(1, rec.prompt.length)) ||
                  40) +
                idx * 7;
              return 22 + (seed % 72);
            });
            hydrated.push({
              id: rec.id,
              title: `Saved Audio · ${modelName}`,
              mode: 'single-tts',
              scriptText: rec.prompt,
              persona: (meta.persona as any) || 'Warm Narrator',
              emotion: (meta.emotion as any) || 'Warm & Inviting',
              pace: meta.pace || 1.0,
              audioObjectUrl: url,
              mimeType: rec.mimeType || 'audio/wav',
              durationSeconds:
                meta.durationSeconds || (rec as any).durationSeconds || 5,
              waveformHeights: waveformBars,
              modelCustomName: modelName,
              providerBadge:
                rec.mimeType === 'audio/mpeg'
                  ? 'OpenAI TTS (MP3)'
                  : 'Gemini Native TTS (PCM→WAV)',
              createdAt:
                typeof rec.createdAt === 'number'
                  ? rec.createdAt
                  : Date.now(),
            });
          }
        }
        if (hydrated.length > 0) {
          setTracks(hydrated);
          setActiveTrackId(hydrated[0].id);
        }
      })
      .catch(() => {
        // Non-fatal hydration failure
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const activeTrack =
    tracks.find((t) => t.id === activeTrackId) || tracks[0] || null;

  const getActiveScriptText = () => {
    if (mode === 'single-tts') return scriptInput.trim();
    return dialogueTurns
      .map((t) => `${t.speaker}: ${t.line.trim()}`)
      .filter((line) => line.length > 6)
      .join('\n');
  };

  const handleAddDialogueTurn = () => {
    const nextSpeaker: 'Host' | 'Guest' =
      dialogueTurns.length % 2 === 0 ? 'Host' : 'Guest';
    setDialogueTurns((prev) => [
      ...prev,
      {
        id: `turn_${Date.now()}`,
        speaker: nextSpeaker,
        persona: nextSpeaker === 'Host' ? 'Studio Host' : 'Calm Educator',
        line: '',
      },
    ]);
  };

  const handleRemoveDialogueTurn = (id: string) => {
    if (dialogueTurns.length <= 1) return;
    setDialogueTurns((prev) => prev.filter((t) => t.id !== id));
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setErrorMsg(
        'Audio file must be under 8 MB for inline multimodal inspection.'
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
      const rawMime = file.type || 'audio/mpeg';
      const safeBlob = createSafeMediaBlobUrl(base64, rawMime);
      if (!safeBlob.ok || !safeBlob.url) {
        setErrorMsg(
          safeBlob.error ||
            'Unsupported audio MIME type. Please upload an MP3 (.mp3) or WAV (.wav) file.'
        );
        return;
      }
      setErrorMsg(null);
      setUploadedAudio({
        name: file.name,
        mimeType: safeBlob.normalizedMime || 'audio/mpeg',
        base64Data: base64,
        objectUrl: safeBlob.url,
      });
    };
    reader.readAsDataURL(file);
  };

  /**
   * Browser Voice Preview: uses `window.speechSynthesis` live, clearly badged
   * "Browser voice, not model audio" and never creates a downloadable file.
   */
  const handleToggleBrowserVoicePreview = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setErrorMsg('Browser speechSynthesis API is not available in this browser.');
      return;
    }

    if (isBrowserPreviewSpeaking) {
      window.speechSynthesis.cancel();
      setIsBrowserPreviewSpeaking(false);
      return;
    }

    const textToSpeak = getActiveScriptText();
    if (!textToSpeak) {
      setErrorMsg('Enter script text first to run Browser Voice Preview.');
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const cleaned = textToSpeak.replace(/\[pause[^\]]*\]/gi, '... ');
      const utterance = new SpeechSynthesisUtterance(cleaned);
      utterance.rate = Math.max(0.75, Math.min(1.5, pace));
      utterance.onend = () => setIsBrowserPreviewSpeaking(false);
      utterance.onerror = () => setIsBrowserPreviewSpeaking(false);
      setIsBrowserPreviewSpeaking(true);
      window.speechSynthesis.speak(utterance);
    } catch {
      setIsBrowserPreviewSpeaking(false);
    }
  };

  /**
   * Separate optional "Generate Director Script / SSML (Script only)" button.
   * Produces text-only annotations without creating any fake audio track.
   */
  const handleGenerateDirectorScriptOnly = async () => {
    if (!activeProfile || !activeSecret?.rawApiKey) {
      setErrorMsg(
        'Connect and unlock an API key in API Keys & Models to generate a Director Script / SSML.'
      );
      return;
    }

    const fullScript = getActiveScriptText();
    if (!fullScript) {
      setErrorMsg('Please enter script text first.');
      return;
    }

    setErrorMsg(null);
    setIsGeneratingScriptOnly(true);

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);

      const directorPrompt = `Produce a text-only Director Script & SSML Pacing Specification (Script only: no audio) for:
- Mode: ${mode === 'multi-speaker' ? 'Multi-Speaker Dialogue (Host & Guest)' : 'Single-Speaker Voiceover'}
- Persona: ${persona}
- Emotion / Style: ${emotion}
- Pace: ${pace}x
- Pronunciation Notes: ${pronunciationNotes || 'Standard'}

Script:
${fullScript}

Output:
1. Performance-ready script with [pause 0.4s] and emphasis cues.
2. Clean <speak>...</speak> SSML block.`;

      const chatRes = await executeByokChatCompletion({
        provider: activeProfile.provider,
        apiFormat: activeProfile.apiFormat,
        endpointUrl: activeProfile.endpointUrl,
        modelId: activeProfile.modelId,
        rawApiKey: activeSecret.rawApiKey,
        customHeadersJson: activeSecret.customHeadersJson,
        optionalParamsJson: activeProfile.optionalParamsJson,
        systemInstruction:
          'You are an Audio Director. Output only structured script and SSML annotations.',
        messages: [
          {
            id: `ssml_${Date.now()}`,
            role: 'user',
            content: directorPrompt,
            timestamp: Date.now(),
            modelCustomName: activeProfile.customName,
          },
        ],
        creativity: 0.5,
        replyLength: 1500,
      });

      setScriptOnlyMarkdown(chatRes.content);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Director script generation failed.'
      );
    } finally {
      setIsGeneratingScriptOnly(false);
    }
  };

  /**
   * Real Audio Generation ONLY (Gemini Native TTS PCM->WAV or OpenAI TTS MP3)
   * or Multimodal Audio Inspection in Mode 3.
   */
  const handleGenerateRealAudioOrInspect = async () => {
    if (!activeProfile || !activeSecret?.rawApiKey) {
      setErrorMsg(
        'Connect and unlock an API key in API Keys & Models first.'
      );
      return;
    }

    setErrorMsg(null);
    setIsGeneratingAudio(true);

    try {
      await ensureAiConsent(activeProfile.provider, activeProfile.endpointUrl);

      const cleanKey = activeSecret.rawApiKey.trim();
      let extraHeaders: Record<string, string> = {};
      if (activeSecret.customHeadersJson) {
        try {
          extraHeaders = JSON.parse(activeSecret.customHeadersJson);
        } catch {
          // validated
        }
      }

      // Mode 3: Multimodal Audio Understanding & Inspection
      if (mode === 'audio-inspect') {
        const inspectPrompt = uploadedAudio
          ? `Audio File Attached: "${uploadedAudio.name}" (${uploadedAudio.mimeType})\nInstruction: ${inspectInstruction}\nProvide a structured Markdown analysis with: 1. Transcript / Content Summary, 2. Vocal Delivery & Pacing Analysis, 3. Actionable Script Improvements.`
          : `Analyze this spoken script for vocal delivery, pacing, breath markers, and clarity:\n\n"${scriptInput}"\n\nInstruction: ${inspectInstruction}`;

        const response = await executeByokChatCompletion({
          provider: activeProfile.provider,
          apiFormat: activeProfile.apiFormat,
          endpointUrl: activeProfile.endpointUrl,
          modelId: activeProfile.modelId,
          rawApiKey: cleanKey,
          customHeadersJson: activeSecret.customHeadersJson,
          optionalParamsJson: activeProfile.optionalParamsJson,
          systemInstruction:
            'You are a Senior Audio Producer and Multimodal Speech Analyst.',
          messages: [
            {
              id: `msg_${Date.now()}`,
              role: 'user',
              content: inspectPrompt,
              timestamp: Date.now(),
              modelCustomName: activeProfile.customName,
            },
          ],
          creativity: 0.5,
          replyLength: 1500,
        });

        setInspectionResultMarkdown(response.content);
        setIsGeneratingAudio(false);
        return;
      }

      if (!canModelProduceSpeech) {
        throw new Error(
          'This model cannot produce speech. Choose a TTS model (e.g., gemini-2.5-flash-preview-tts or tts-1), or use Browser Voice Preview.'
        );
      }

      const fullScript = getActiveScriptText();
      if (!fullScript) {
        throw new Error('Please enter script text before generating audio.');
      }

      let decodedUrl: string | undefined;
      let decodedMime = 'audio/wav';
      let providerBadge: GeneratedAudioTrack['providerBadge'] =
        'Gemini Native TTS (PCM→WAV)';

      // PATH A: Native Gemini TTS (`gemini-*-tts`) -> raw 16-bit PCM wrapped in 44-byte RIFF/WAV
      if (isGeminiTtsModel) {
        const base = activeProfile.endpointUrl.replace(/\/+$/, '');
        const geminiUrl = base.includes(':generateContent')
          ? base
          : `${base}/${encodeURIComponent(
              activeProfile.modelId
            )}:generateContent`;

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
          ...extraHeaders,
        };

        // Put emotion & pace as natural-language style instructions in the text prompt
        const paceDescriptor =
          pace < 0.9
            ? 'at a measured, unhurried pace'
            : pace > 1.15
            ? 'at a brisk, energetic pace'
            : 'at a natural conversational pace';

        const naturalStylePrompt =
          mode === 'multi-speaker'
            ? `Read the following multi-speaker dialogue in a ${emotion.toLowerCase()} tone ${paceDescriptor}${
                pronunciationNotes
                  ? ` (Pronunciation guide: ${pronunciationNotes})`
                  : ''
              }:\n\n${fullScript}`
            : `Say in a ${emotion.toLowerCase()} tone ${paceDescriptor}${
                pronunciationNotes
                  ? ` (Pronunciation guide: ${pronunciationNotes})`
                  : ''
              }:\n${fullScript}`;

        const hostTurn = dialogueTurns.find((t) => t.speaker === 'Host');
        const guestTurn = dialogueTurns.find((t) => t.speaker === 'Guest');
        const hostVoiceName =
          GEMINI_VOICE_MAP[hostTurn?.persona || 'Studio Host'] || 'Puck';
        const guestVoiceName =
          GEMINI_VOICE_MAP[guestTurn?.persona || 'Calm Educator'] || 'Aoede';

        const speechConfig =
          mode === 'multi-speaker'
            ? {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: [
                    {
                      speaker: 'Host',
                      voiceConfig: {
                        prebuiltVoiceConfig: {
                          voiceName: hostVoiceName,
                        },
                      },
                    },
                    {
                      speaker: 'Guest',
                      voiceConfig: {
                        prebuiltVoiceConfig: {
                          voiceName: guestVoiceName,
                        },
                      },
                    },
                  ],
                },
              }
            : {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: GEMINI_VOICE_MAP[persona] || 'Kore',
                  },
                },
              };

        const geminiPayload = {
          contents: [
            {
              role: 'user',
              parts: [{ text: naturalStylePrompt }],
            },
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig,
          },
        };

        const proxyEnv = await relayJsonFetch({
          scope: 'voice_gen_submit',
          targetUrl: geminiUrl,
          method: 'POST',
          headers,
          payload: geminiPayload,
        });
        const status = proxyEnv.status;
        const data = proxyEnv.data;

        if (!proxyEnv.ok || status >= 400 || data?.error) {
          throw new Error(
            data?.error?.message ||
              proxyEnv.error ||
              `Gemini TTS failed with HTTP ${status}. Ensure your model ID supports responseModalities: ["AUDIO"] (e.g. gemini-2.5-flash-preview-tts).`
          );
        }

        const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
        const audioPart = parts.find(
          (p) => p?.inlineData?.data && p?.inlineData?.mimeType
        );

        if (!audioPart) {
          throw new Error(
            `Gemini TTS response did not contain inlineData audio bytes. Raw candidate keys: [${Object.keys(
              data?.candidates?.[0] || data || {}
            ).join(', ')}]`
          );
        }

        const safeWav = createSafeMediaBlobUrl(
          audioPart.inlineData.data,
          audioPart.inlineData.mimeType
        );

        if (!safeWav.ok || !safeWav.url) {
          throw new Error(
            safeWav.error || 'Failed to wrap Gemini PCM audio into WAV.'
          );
        }

        decodedUrl = safeWav.url;
        objectUrlsRef.current.push(safeWav.url);
        decodedMime = safeWav.normalizedMime || 'audio/wav';
        providerBadge = 'Gemini Native TTS (PCM→WAV)';
      } else if (isOpenAiTtsModel) {
        // PATH B: OpenAI TTS (/v1/audio/speech) -> checks res.ok and surfaces real HTTP error
        const ttsUrl = activeProfile.endpointUrl
          .toLowerCase()
          .includes('/audio/speech')
          ? activeProfile.endpointUrl.trim()
          : 'https://api.openai.com/v1/audio/speech';

        const res = await guardedFetch('voice_gen_submit', () =>
          fetch(ttsUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${cleanKey}`,
              ...extraHeaders,
            },
            body: JSON.stringify({
              model: activeProfile.modelId.toLowerCase().includes('tts')
                ? activeProfile.modelId
                : 'tts-1',
              input: fullScript,
              voice: OPENAI_VOICE_MAP[persona] || 'alloy',
              speed: pace,
              response_format: 'mp3',
            }),
          })
        );

        if (!res.ok) {
          let errDetail = `HTTP ${res.status}`;
          try {
            const errJson = await res.json();
            if (errJson?.error?.message) {
              errDetail = `HTTP ${res.status}: ${errJson.error.message}`;
            }
          } catch {
            const txt = await res.text().catch(() => '');
            if (txt) errDetail = `HTTP ${res.status}: ${txt.slice(0, 220)}`;
          }
          throw new Error(`OpenAI TTS request failed (${errDetail})`);
        }

        const arrayBuffer = await res.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        const safeAudio = createSafeMediaBlobUrl(btoa(binary), 'audio/mpeg');
        if (!safeAudio.ok || !safeAudio.url) {
          throw new Error(
            safeAudio.error || 'Failed to decode OpenAI MP3 response.'
          );
        }
        decodedUrl = safeAudio.url;
        objectUrlsRef.current.push(safeAudio.url);
        decodedMime = 'audio/mpeg';
        providerBadge = 'OpenAI TTS (MP3)';
      }

      if (!decodedUrl) {
        throw new Error('No audio stream was produced by the TTS provider.');
      }

      const waveformBars = Array.from({ length: 42 }, (_, idx) => {
        const seed =
          (fullScript.charCodeAt(idx % fullScript.length) || 40) + idx * 7;
        return 22 + (seed % 72);
      });

      const newTrack: GeneratedAudioTrack = {
        id: `track_${Date.now()}`,
        title:
          mode === 'multi-speaker'
            ? `Dialogue (${dialogueTurns.length} turns) · ${persona}`
            : `${persona} · ${emotion}`,
        mode,
        scriptText: fullScript,
        persona,
        emotion,
        pace,
        audioObjectUrl: decodedUrl,
        mimeType: decodedMime,
        durationSeconds: Math.max(3, Math.round(fullScript.length / 16)),
        waveformHeights: waveformBars,
        modelCustomName: activeProfile.customName,
        providerBadge,
        createdAt: Date.now(),
      };

      setTracks((prev) => [newTrack, ...prev]);
      setActiveTrackId(newTrack.id);
      setAssistedVoicePreview(null);

      // Persist real generated audio Blob in IndexedDB assets store (100MB/500MB quota enforced)
      fetch(decodedUrl)
        .then((r) => r.blob())
        .then((blobData) =>
          persistMediaBlobAssetToIndexedDb({
            id: newTrack.id,
            workspaceId: 'voice_gen',
            kind: 'audio',
            mimeType: decodedMime,
            prompt: fullScript,
            modelLabel: `${activeProfile.customName} (${activeProfile.modelId})`,
            durationSeconds: newTrack.durationSeconds,
            sizeBytes: blobData.size,
            createdAt: newTrack.createdAt,
            blobData,
          })
        )
        .catch(() => {
          // Non-fatal quota handling
        });
    } catch (err) {
      const rawErr =
        err instanceof Error ? err.message : 'Voice generation failed.';
      setErrorMsg(
        sanitizeErrorMessage(
          rawErr,
          activeSecret?.rawApiKey ? [activeSecret.rawApiKey] : []
        ).sanitizedMessage
      );
    } finally {
      setIsGeneratingAudio(false);
    }
  };

  const togglePlayPause = () => {
    if (!audioRef.current || !activeTrack) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current.playbackRate = playbackSpeed;
      audioRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#FFF8F3] p-5 md:p-6">
      {/* Top Studio Header & 3-Mode Selector */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[28px] border border-[#E6CFC2] bg-[#FFFFFF] p-5 shadow-[0_8px_28px_rgba(48,37,31,0.05)]">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#783D28]">
              Real TTS &amp; Multimodal Audio Studio
            </span>
            <span className="text-[12px] text-[#7A6459]">
              · Active Key:{' '}
              <strong className="text-[#30251F]">
                {activeProfile
                  ? `${activeProfile.customName} (${activeProfile.modelId})`
                  : 'None Connected'}
              </strong>
            </span>
          </div>
          <h2 className="mt-1 font-heading text-[21px] font-extrabold tracking-[-0.02em] text-[#30251F]">
            Voice Generation: Gemini PCM→WAV TTS &amp; OpenAI Speech
          </h2>
        </div>

        {/* 3 Core Audio Modes */}
        <M3SegmentedGroup<VoiceMode>
          layoutGroupId="voice-gen-mode"
          ariaLabel="Voice studio mode"
          size="sm"
          value={mode}
          onChange={(next) => setMode(next)}
          options={[
            {
              id: 'single-tts',
              label: '1. Text → Speech',
              icon: <Volume2 className="h-3.5 w-3.5" />,
            },
            {
              id: 'multi-speaker',
              label: '2. Dialogue (Max 2)',
              icon: <Users className="h-3.5 w-3.5" />,
            },
            {
              id: 'audio-inspect',
              label: '3. Audio Inspection',
              icon: <FileAudio className="h-3.5 w-3.5" />,
            },
          ]}
        />
      </div>

      {errorMsg && (
        <div className="mb-4 flex items-center justify-between rounded-[14px] border border-[#A84436]/30 bg-[#FBEAE5] px-4 py-3 text-[13px] text-[#A84436]">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          {!activeProfile && (
            <button
              type="button"
              onClick={() => onOpenModelsManager('voice')}
              className="rounded-[10px] bg-[#A84436] px-3 py-1 text-[12px] font-semibold text-[#FFFFFF]"
            >
              Connect Key
            </button>
          )}
        </div>
      )}

      {/* Compatibility Guard rendered directly above the composer */}
      {mode !== 'audio-inspect' && (
        <div className="mb-4">
          <WorkspaceCompatibilityGuard
            workspaceId="voice_gen"
            activeProfile={activeProfile}
            allProfiles={effectiveProfiles}
            onSelectModel={(id) => {
              handleSelectModel(id);
              setAssistedStudioMode(false);
            }}
            onOpenConnectKey={(presetModality) =>
              handleOpenModels(presetModality)
            }
            onEnableAssistedStudioMode={() => {
              setAssistedStudioMode(true);
              setAssistedVoicePreview({
                scriptText: getActiveScriptText(),
                persona,
                emotion,
                pace,
                createdAt: Date.now(),
              });
            }}
            isAssistedStudioActive={assistedStudioMode}
          />
        </div>
      )}

      {/* Assisted Studio Preview Output Card (Separate from real gallery, never saved to IndexedDB, no download button) */}
      <AnimatePresence>
        {assistedVoicePreview && (
          <motion.div
            key="assisted-voice-preview"
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={M3_SPRINGS.expressiveDefaultSpatial}
            className="mb-5 p-5 rounded-[28px] bg-[#FFF2E9] border-2 border-dashed border-[#DF6842]/55 space-y-3"
          >
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[#A84436]">
                Preview: not generated by the model
              </span>
              <M3RippleButton
                type="button"
                morph="pill"
                onClick={() => setAssistedVoicePreview(null)}
                className="min-h-[36px] px-3 py-1 rounded-[10px] border border-[#E6CFC2] bg-[#FFFFFF] text-[12px] font-semibold text-[#30251F] hover:bg-[#FCECE1]"
              >
                Dismiss Preview
              </M3RippleButton>
            </div>
            <div className="p-4 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] space-y-2.5">
              <div className="text-[12px] font-mono text-[#7A6459]">
                Persona: <strong className="text-[#30251F]">{assistedVoicePreview.persona}</strong> · Tone:{' '}
                <strong className="text-[#30251F]">{assistedVoicePreview.emotion}</strong> · Pace:{' '}
                <strong className="text-[#30251F]">{assistedVoicePreview.pace.toFixed(2)}x</strong>
              </div>
              <p className="text-[13px] text-[#30251F] whitespace-pre-wrap">
                {assistedVoicePreview.scriptText}
              </p>
              <div className="pt-1 flex items-center flex-wrap gap-2.5">
                <M3RippleButton
                  type="button"
                  morph="pill"
                  onClick={handleToggleBrowserVoicePreview}
                  className="min-h-[40px] px-4 py-1.5 rounded-[10px] bg-[#FFE1D0] border border-[#DF6842]/35 text-[#783D28] text-[12px] font-semibold flex items-center gap-1.5 hover:bg-[#F47F55]/30"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>
                    {isBrowserPreviewSpeaking
                      ? 'Stop Browser Speech Synthesis'
                      : 'Play Local Browser Speech Synthesis'}
                  </span>
                </M3RippleButton>
                <span className="text-[11px] text-[#7A6459]">
                  No download button · Excluded from real audio gallery &amp; IndexedDB
                </span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Column: Voice Parameters + Script / Dialogue / Audio Input */}
        <div className="space-y-5 lg:col-span-7">
          {/* Voice Persona & Natural-Language Style Controls (No fake pitch parameter) */}
          {mode !== 'audio-inspect' && (
            <div className="rounded-[28px] border border-[#E6CFC2] bg-[#FFFFFF] p-5 shadow-[0_8px_28px_rgba(48,37,31,0.05)]">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#30251F]">
                  <Sliders className="h-4 w-4 text-[#DF6842]" />
                  Voice Persona &amp; Natural-Language Style Controls
                </div>
                <span className="font-mono text-[11px] text-[#7A6459]">
                  Gemini Voice: {GEMINI_VOICE_MAP[persona]} · OpenAI:{' '}
                  {OPENAI_VOICE_MAP[persona]}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#7A6459]">
                    Voice Persona
                  </label>
                  <M3Select
                    value={persona}
                    ariaLabel="Voice persona"
                    options={PERSONAS.map((p) => ({
                      value: p,
                      label: p,
                      description: `Gemini: ${GEMINI_VOICE_MAP[p]}`,
                    }))}
                    onChange={(val) => setPersona(val as VoicePersona)}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#7A6459]">
                    Speaking Style / Emotion
                  </label>
                  <M3Select
                    value={emotion}
                    ariaLabel="Speaking style or emotion"
                    options={EMOTIONS.map((em) => ({
                      value: em,
                      label: em,
                    }))}
                    onChange={(val) => setEmotion(val as SpeakingEmotion)}
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[12px] font-medium text-[#7A6459]">
                    <span>Speaking Pace</span>
                    <span className="font-mono text-[#30251F]">
                      {pace.toFixed(2)}x
                    </span>
                  </div>
                  <M3Slider
                    min={0.75}
                    max={1.5}
                    step={0.05}
                    value={pace}
                    stops={4}
                    ariaLabel="Speaking pace multiplier"
                    formatValue={(v) => `${v.toFixed(2)}x`}
                    onChange={setPace}
                  />
                </div>
              </div>

              <div className="mt-3">
                <label className="mb-1 block text-[12px] font-medium text-[#7A6459]">
                  Phonetic &amp; Pronunciation Notes (Optional)
                </label>
                <input
                  type="text"
                  value={pronunciationNotes}
                  onChange={(e) => setPronunciationNotes(e.target.value)}
                  placeholder="e.g., Pebble -> PEB-uhl; SQL -> S-Q-L"
                  className="w-full rounded-[14px] border border-[#E6CFC2] bg-[#FFF8F3] px-3.5 py-2 text-[13px] text-[#30251F] focus:border-[#F47F55] focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Mode-Specific Composer */}
          <div className="rounded-[28px] border border-[#E6CFC2] bg-[#FFFFFF] p-5 shadow-[0_8px_28px_rgba(48,37,31,0.05)]">
            {mode === 'single-tts' && (
              <>
                <div className="mb-2 flex items-center justify-between">
                  <label className="text-[13px] font-semibold text-[#30251F]">
                    Single-Speaker Voiceover Script
                  </label>
                  <span className="text-[11px] text-[#7A6459]">
                    Style &amp; pace instructions applied to TTS request
                  </span>
                </div>
                <textarea
                  rows={6}
                  value={scriptInput}
                  onChange={(e) => setScriptInput(e.target.value)}
                  placeholder="Enter narration script..."
                  className="w-full rounded-[14px] border border-[#F0DED2] bg-[#FFF8F3] p-3.5 text-[14px] leading-relaxed text-[#30251F] focus:border-[#F47F55] focus:outline-none"
                />
              </>
            )}

            {mode === 'multi-speaker' && (
              <>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-[#30251F]">
                    Multi-Speaker Dialogue Builder (Host &amp; Guest · Max 2 Speakers)
                  </span>
                  <M3RippleButton
                    type="button"
                    tone="warm"
                    morph="pill"
                    onClick={handleAddDialogueTurn}
                    className="min-h-[38px] flex items-center gap-1 rounded-[10px] border border-[#EBD6C8] bg-[#FFF0E5] px-3.5 py-1 text-[12px] font-semibold text-[#783D28] hover:bg-[#FFE1D0]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Speaker Turn
                  </M3RippleButton>
                </div>

                <div className="space-y-3">
                  {dialogueTurns.map((turn, index) => (
                    <div
                      key={turn.id}
                      className="rounded-[16px] border border-[#EBD6C8] bg-[#FFF8F3] p-3.5"
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-[6px] bg-[#FFE1D0] px-2.5 py-0.5 text-[11px] font-semibold text-[#783D28]">
                            Turn #{index + 1}
                          </span>
                          <M3Select
                            size="sm"
                            value={turn.speaker}
                            ariaLabel={`Speaker for turn ${index + 1}`}
                            className="min-w-[100px]"
                            options={[
                              { value: 'Host', label: 'Host' },
                              { value: 'Guest', label: 'Guest' },
                            ]}
                            onChange={(val) => {
                              const nextSpeaker = val as 'Host' | 'Guest';
                              setDialogueTurns((prev) =>
                                prev.map((t) =>
                                  t.id === turn.id ? { ...t, speaker: nextSpeaker } : t
                                )
                              );
                            }}
                          />
                          <M3Select
                            size="sm"
                            value={turn.persona}
                            ariaLabel={`Voice persona for turn ${index + 1}`}
                            className="min-w-[170px]"
                            options={PERSONAS.map((p) => ({
                              value: p,
                              label: `${p} (${GEMINI_VOICE_MAP[p]})`,
                            }))}
                            onChange={(val) => {
                              const nextPersona = val as VoicePersona;
                              setDialogueTurns((prev) =>
                                prev.map((t) =>
                                  t.id === turn.id ? { ...t, persona: nextPersona } : t
                                )
                              );
                            }}
                          />
                        </div>
                        {dialogueTurns.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveDialogueTurn(turn.id)}
                            className="text-[#7A6459] hover:text-[#A84436]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        value={turn.line}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDialogueTurns((prev) =>
                            prev.map((t) =>
                              t.id === turn.id ? { ...t, line: val } : t
                            )
                          );
                        }}
                        placeholder="Enter spoken dialogue line..."
                        className="w-full rounded-[10px] border border-[#F0DED2] bg-[#FFFFFF] p-2.5 text-[13px] text-[#30251F] focus:border-[#F47F55] focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}

            {mode === 'audio-inspect' && (
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-[13px] font-semibold text-[#30251F]">
                    Upload Reference Audio (.mp3 / .wav) for Multimodal Inspection
                  </label>
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-[14px] border border-dashed border-[#F0DED2] bg-[#FFF8F3] p-5 text-center transition-colors hover:border-[#F47F55]">
                    <Upload className="mb-1.5 h-5 w-5 text-[#DF6842]" />
                    <span className="text-[13px] font-medium text-[#30251F]">
                      {uploadedAudio
                        ? `Loaded: ${uploadedAudio.name} (${uploadedAudio.mimeType})`
                        : 'Click to select MP3 or WAV audio clip (up to 8 MB)'}
                    </span>
                    <span className="mt-0.5 text-[11px] text-[#7A6459]">
                      Validated via allowlisted MIME guard (audio/mpeg, audio/wav)
                    </span>
                    <input
                      type="file"
                      accept="audio/mpeg,audio/mp3,audio/wav"
                      onChange={handleAudioUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                <div>
                  <label className="mb-1 block text-[12px] font-medium text-[#7A6459]">
                    Inspection &amp; Coaching Instruction
                  </label>
                  <textarea
                    rows={3}
                    value={inspectInstruction}
                    onChange={(e) => setInspectInstruction(e.target.value)}
                    className="w-full rounded-[12px] border border-[#F0DED2] bg-[#FFF8F3] p-3 text-[13px] text-[#30251F] focus:border-[#F47F55] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Non-TTS Model Notice */}
            {mode !== 'audio-inspect' && !canModelProduceSpeech && (
              <div className="mt-4 rounded-[14px] border border-[#A84436]/30 bg-[#FBEAE5] p-3 text-[13px] text-[#A84436]">
                <strong>
                  This model cannot produce speech. Choose a TTS model, or use
                  Browser Voice Preview.
                </strong>{' '}
                (Connect a Gemini TTS model like{' '}
                <code className="font-mono">gemini-2.5-flash-preview-tts</code>{' '}
                or an OpenAI TTS model like <code className="font-mono">tts-1</code>{' '}
                to generate downloadable model audio.)
              </div>
            )}

            {/* Action Buttons: Generate Audio | Browser Voice Preview | Script Only */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
              {mode !== 'audio-inspect' ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <M3RippleButton
                      type="button"
                      onClick={handleToggleBrowserVoicePreview}
                      className="min-h-[44px] flex items-center gap-1.5 rounded-[12px] border border-[#E6CFC2] bg-[#FCECE1] px-4 py-2 text-[13px] font-semibold text-[#783D28] hover:bg-[#FFE1D0]"
                    >
                      {isBrowserPreviewSpeaking ? (
                        <>
                          <Square className="h-3.5 w-3.5" />
                          Stop Browser Voice Preview
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5" />
                          Browser Voice Preview
                        </>
                      )}
                    </M3RippleButton>

                    <M3RippleButton
                      type="button"
                      disabled={isGeneratingScriptOnly}
                      onClick={handleGenerateDirectorScriptOnly}
                      className="min-h-[44px] flex items-center gap-1.5 rounded-[12px] border border-[#E6CFC2] bg-[#FFF8F3] px-4 py-2 text-[13px] font-semibold text-[#30251F] hover:border-[#F47F55] disabled:opacity-50"
                    >
                      <FileText className="h-3.5 w-3.5 text-[#DF6842]" />
                      {isGeneratingScriptOnly
                        ? 'Writing Script...'
                        : 'Director Script / SSML (Script only)'}
                    </M3RippleButton>
                  </div>

                  <M3RippleButton
                    type="button"
                    disabled={isGeneratingAudio || !canModelProduceSpeech}
                    onClick={handleGenerateRealAudioOrInspect}
                    className="min-h-[46px] flex items-center gap-2 rounded-[12px] bg-[#F47F55] px-5 py-2.5 text-[13px] font-semibold text-[#30251F] shadow-xs transition-colors hover:bg-[#DF6842] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Sparkles className="h-4 w-4" />
                    {isGeneratingAudio ? 'Generating Audio...' : 'Generate Audio'}
                  </M3RippleButton>
                </>
              ) : (
                <M3RippleButton
                  type="button"
                  disabled={isGeneratingAudio}
                  onClick={handleGenerateRealAudioOrInspect}
                  className="ml-auto min-h-[46px] flex items-center gap-2 rounded-[12px] bg-[#F47F55] px-5 py-2.5 text-[13px] font-semibold text-[#30251F] shadow-xs transition-colors hover:bg-[#DF6842] disabled:opacity-50"
                >
                  <Sparkles className="h-4 w-4" />
                  {isGeneratingAudio
                    ? 'Inspecting Audio...'
                    : 'Run Multimodal Audio Inspection'}
                </M3RippleButton>
              )}
            </div>
            {(isGeneratingAudio || isGeneratingScriptOnly) && (
              <div className="mt-3">
                <M3WavyProgress
                  label={
                    isGeneratingAudio
                      ? 'Synthesizing audio'
                      : 'Writing director script'
                  }
                />
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Real Model Audio Player OR Browser Voice Preview Notice + Script-Only Output */}
        <div className="space-y-5 lg:col-span-5">
          {/* Live Browser Voice Preview Banner (No Download Button) */}
          {isBrowserPreviewSpeaking && (
            <div className="rounded-[18px] border border-[#F47F55] bg-[#FFF0E5] p-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-[6px] bg-[#FFE1D0] px-3 py-0.5 text-[11px] font-bold text-[#783D28]">
                  Browser voice, not model audio
                </span>
                <button
                  type="button"
                  onClick={handleToggleBrowserVoicePreview}
                  className="text-[12px] font-semibold text-[#A84436] hover:underline"
                >
                  Stop
                </button>
              </div>
              <p className="mt-2 text-[13px] text-[#30251F]">
                Speaking live via <code className="font-mono">window.speechSynthesis</code>. No audio file is generated or downloadable in browser preview mode.
              </p>
            </div>
          )}

          {/* Warm Apricot Waveform Audio Player Card (Real TTS Model Audio Only) */}
          <div className="rounded-[28px] border border-[#E6CFC2] bg-[#FCECE1] p-5 shadow-[0_8px_28px_rgba(48,37,31,0.06)]">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-[14px] bg-[#F47F55] text-[#30251F]">
                  <Mic className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-heading text-[15px] font-bold text-[#30251F]">
                    Warm Apricot Model Audio Player
                  </h3>
                  <p className="text-[11px] text-[#7A6459]">
                    {activeTrack
                      ? `${activeTrack.title} · ${activeTrack.providerBadge}`
                      : 'Connect a Gemini TTS or OpenAI TTS model to generate real audio'}
                  </p>
                </div>
              </div>

              {activeTrack && (
                <div className="flex items-center gap-1.5">
                  <a
                    href={activeTrack.audioObjectUrl}
                    download={`pebble-tts-${activeTrack.id}.${
                      activeTrack.mimeType === 'audio/mpeg' ? 'mp3' : 'wav'
                    }`}
                    className="min-h-[44px] flex items-center gap-1.5 rounded-[10px] border border-[#F0DED2] bg-[#FFFFFF] px-3 py-1.5 text-[12px] font-semibold text-[#30251F] hover:border-[#F47F55]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#DF6842]" />
                    Download {activeTrack.mimeType === 'audio/mpeg' ? 'MP3' : 'WAV'}
                  </a>
                  <ReportFlagButton
                    workspaceId="voice-gen"
                    provider={activeProfile?.provider || 'unknown'}
                    modelId={activeProfile?.modelId || activeTrack.modelCustomName}
                    excerptText={`[Generated Audio Track: ${activeTrack.title}]\n${activeTrack.scriptText}`}
                    onHideReply={() => {
                      setTracks((prev) =>
                        prev.filter((t) => t.id !== activeTrack.id)
                      );
                      setActiveTrackId(null);
                    }}
                  />
                </div>
              )}
            </div>

            {/* Waveform Bars or Waveform Skeleton during Audio Generation */}
            {isGeneratingAudio ? (
              <SkeletonRegion
                label="audio waveform synthesis"
                className="my-4 flex h-20 items-end justify-between gap-1 rounded-[14px] border border-[#F0DED2] bg-[#FFFFFF] px-4 py-3"
              >
                {Array.from({ length: 36 }, (_, i) => 22 + ((i * 13) % 58)).map(
                  (barH, idx) => (
                    <Skeleton
                      key={idx}
                      w="w-1.5"
                      h="h-full"
                      radius="pill"
                      style={{ height: `${barH}%` }}
                    />
                  )
                )}
              </SkeletonRegion>
            ) : (
              <div className="my-4 flex h-20 items-end justify-between gap-1 rounded-[14px] border border-[#F0DED2] bg-[#FFFFFF] px-4 py-3">
                {(
                  activeTrack?.waveformHeights ||
                  Array.from({ length: 36 }, (_, i) => 18 + ((i * 11) % 45))
                ).map((barHeight, idx) => (
                  <div
                    key={idx}
                    style={{ height: `${barHeight}%` }}
                    className={`w-1.5 rounded-full transition-all duration-300 ${
                      activeTrack
                        ? isPlaying
                          ? 'bg-[#F47F55] animate-pulse'
                          : 'bg-[#F47F55]/80'
                        : 'bg-[#F0DED2]'
                    }`}
                  />
                ))}
              </div>
            )}

            {activeTrack ? (
              <>
                <audio
                  ref={audioRef}
                  src={activeTrack.audioObjectUrl}
                  onTimeUpdate={() =>
                    setCurrentTime(audioRef.current?.currentTime || 0)
                  }
                  onEnded={() => setIsPlaying(false)}
                  className="hidden"
                />

                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                    className="min-h-[44px] min-w-[44px] p-0.5 flex shrink-0 items-center justify-center cursor-pointer"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-[#F47F55] text-[#30251F] transition-colors hover:bg-[#DF6842]">
                      {isPlaying ? (
                        <Pause className="h-4 w-4" />
                      ) : (
                        <Play className="h-4 w-4 translate-x-0.5" />
                      )}
                    </span>
                  </button>

                  <div className="flex-1">
                    <M3Slider
                      min={0}
                      max={Math.max(activeTrack.durationSeconds, 0.1)}
                      step={0.1}
                      value={Math.min(currentTime, activeTrack.durationSeconds)}
                      ariaLabel="Audio playback position"
                      formatValue={(t) => `${t.toFixed(1)}s`}
                      onChange={(t) => {
                        setCurrentTime(t);
                        if (audioRef.current) {
                          audioRef.current.currentTime = t;
                        }
                      }}
                    />
                    <div className="flex justify-between font-mono text-[11px] text-[#7A6459]">
                      <span>{currentTime.toFixed(1)}s</span>
                      <span>{activeTrack.durationSeconds.toFixed(1)}s</span>
                    </div>
                  </div>

                  <M3RippleButton
                    type="button"
                    tone="warm"
                    morph="pill"
                    onClick={() => {
                      const nextSpeed =
                        playbackSpeed === 1
                          ? 1.25
                          : playbackSpeed === 1.25
                          ? 1.5
                          : 1;
                      setPlaybackSpeed(nextSpeed);
                      if (audioRef.current) {
                        audioRef.current.playbackRate = nextSpeed;
                      }
                    }}
                    className="min-h-[44px] min-w-[48px] rounded-[10px] border border-[#EBD6C8] bg-[#FFFFFF] hover:bg-[#FCECE1] px-3 py-1 font-mono text-[12px] font-semibold text-[#30251F] cursor-pointer"
                  >
                    {playbackSpeed}x
                  </M3RippleButton>
                </div>
              </>
            ) : (
              <p className="text-center text-[12px] text-[#7A6459]">
                No model audio synthesized yet. Zero synthetic or fake audio is
                ever generated.
              </p>
            )}
          </div>

          {/* Separate Optional "Script Only" or Multimodal Inspection Panel */}
          <div className="rounded-[28px] border border-[#E6CFC2] bg-[#FFFFFF] p-5 shadow-[0_8px_28px_rgba(48,37,31,0.05)]">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="font-heading text-[14px] font-bold text-[#30251F]">
                {mode === 'audio-inspect'
                  ? 'Multimodal Audio Inspection Report'
                  : 'Director Script / SSML Output'}
              </h4>
              <div className="flex items-center gap-1.5">
                {mode !== 'audio-inspect' && (
                  <span className="rounded-[6px] bg-[#F3E6DE] px-2.5 py-0.5 text-[11px] font-semibold text-[#783D28]">
                    Script only
                  </span>
                )}
                {(mode === 'audio-inspect'
                  ? Boolean(inspectionResultMarkdown)
                  : Boolean(scriptOnlyMarkdown)) && (
                  <ReportFlagButton
                    workspaceId="voice-gen"
                    provider={activeProfile?.provider || 'unknown'}
                    modelId={activeProfile?.modelId || 'unknown'}
                    excerptText={
                      mode === 'audio-inspect'
                        ? inspectionResultMarkdown
                        : scriptOnlyMarkdown
                    }
                    onHideReply={() => {
                      if (mode === 'audio-inspect') {
                        setInspectionResultMarkdown('');
                      } else {
                        setScriptOnlyMarkdown('');
                      }
                    }}
                  />
                )}
              </div>
            </div>

            {mode === 'audio-inspect' ? (
              inspectionResultMarkdown ? (
                <div className="max-h-[320px] overflow-y-auto rounded-[14px] bg-[#FFF8F3] p-3.5 text-[13px]">
                  <SanitizedMarkdownRenderer
                    content={inspectionResultMarkdown}
                  />
                </div>
              ) : (
                <p className="text-[13px] text-[#7A6459]">
                  Upload an audio clip or run inspection to view transcription,
                  vocal cadence diagnostics, and coaching notes.
                </p>
              )
            ) : scriptOnlyMarkdown ? (
              <div className="max-h-[320px] overflow-y-auto rounded-[14px] bg-[#FFF8F3] p-3.5 text-[13px]">
                <SanitizedMarkdownRenderer content={scriptOnlyMarkdown} />
              </div>
            ) : (
              <p className="text-[13px] text-[#7A6459]">
                Click{' '}
                <strong>Director Script / SSML (Script only)</strong> with any
                connected model to generate performance notes and{' '}
                <code className="font-mono">&lt;speak&gt;</code> tags without
                generating audio.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
