'use client';

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  KeyRound,
  Plus,
  Trash2,
  Copy,
  Edit3,
  CheckCircle2,
  AlertCircle,
  Lock,
  Unlock,
  ChevronDown,
  Eye,
  EyeOff,
  Activity,
  ShieldAlert,
  ShieldCheck,
  Database,
  Check,
  RefreshCw,
} from 'lucide-react';
import {
  PROVIDER_PRESETS,
  ProviderType,
  StorageMode,
  UserModelProfile,
  ConnectionStatus,
  DecryptedSecretBundle,
  ModelModality,
} from '@/lib/types';
import { getModelModalities } from './workspaces/WorkspaceCompatibilityGuard';
import {
  encryptSecretBundle,
  decryptSecretBundle,
  maskApiKey,
  validateJsonObjectString,
  MIN_PASSPHRASE_LENGTH,
  PBKDF2_ITERATIONS,
} from '@/lib/crypto-vault';
import {
  testModelConnection,
  fetchProviderModelsList,
} from '@/lib/api-adapters';
import { ModelGeometricAvatar } from './PebbleBrand';
import { Skeleton, SkeletonRegion } from './skeletons/SkeletonPrimitives';
import { useDelayedLoading } from './skeletons/useSkeletonTiming';
import { M3_SPRINGS } from '@/lib/m3-motion';
import {
  M3SegmentedGroup,
  M3RippleButton,
  M3ExpressiveShapeBadge,
  M3Select,
  M3WavySpinner,
  M3WavyProgress,
} from './m3/M3ExpressivePrimitives';

const PROVIDER_MODEL_CHIPS: Record<ProviderType, { id: string; label: string }[]> = {
  gemini: [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { id: 'imagen-3.0-generate-002', label: 'Imagen 3' },
    { id: 'veo-2.0-generate-001', label: 'Veo 2 Video' },
  ],
  openai: [
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'gpt-4o-mini', label: 'GPT-4o Mini' },
    { id: 'o3-mini', label: 'o3-mini' },
  ],
  anthropic: [
    { id: 'claude-3-7-sonnet-20250219', label: 'Claude 3.7 Sonnet' },
    { id: 'claude-3-5-haiku-20241022', label: 'Claude 3.5 Haiku' },
  ],
  openrouter: [
    { id: 'anthropic/claude-3.7-sonnet', label: 'Claude 3.7 (OR)' },
    { id: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro (OR)' },
    { id: 'deepseek/deepseek-r1', label: 'DeepSeek R1' },
  ],
  custom: [
    { id: 'llama3.2:latest', label: 'Llama 3.2 (Local)' },
    { id: 'qwen2.5-coder:latest', label: 'Qwen 2.5 Coder' },
  ],
};

function getDefaultModelNameForProvider(prov: ProviderType): string {
  const firstChip = PROVIDER_MODEL_CHIPS[prov]?.[0];
  return firstChip ? firstChip.label : PROVIDER_PRESETS[prov].label;
}

function getDefaultModelIdForProvider(prov: ProviderType): string {
  const firstChip = PROVIDER_MODEL_CHIPS[prov]?.[0];
  return firstChip ? firstChip.id : '';
}

function isPlaceholderModelText(val: string): boolean {
  return /^fetch models\b/i.test(val.trim());
}

export function ModelsManagerView({
  profiles,
  activeModelId,
  unlockedSecretsMap,
  onSaveProfile,
  onDeleteProfile,
  onSelectActiveModel,
  onUnlockSecretInMemory,
  onPurgeAllKeys,
  onReturnToChat,
  onLockVault,
  onOpenDataBackup,
  onOpenPrivacyGuarantee,
  presetModality,
  onClearPresetModality,
}: {
  profiles: UserModelProfile[];
  activeModelId: string | null;
  unlockedSecretsMap: Record<string, DecryptedSecretBundle>;
  onSaveProfile: (
    profile: UserModelProfile,
    secretBundleForSession: DecryptedSecretBundle
  ) => void;
  onDeleteProfile: (id: string) => void;
  onSelectActiveModel: (id: string) => void;
  onUnlockSecretInMemory: (
    id: string,
    secretBundle: DecryptedSecretBundle
  ) => void;
  onPurgeAllKeys: () => void;
  onReturnToChat: () => void;
  onLockVault?: () => void;
  onOpenDataBackup?: () => void;
  onOpenPrivacyGuarantee?: () => void;
  presetModality?: ModelModality | null;
  onClearPresetModality?: () => void;
}) {
  // Form State (prefilled with provider's default model name & identifier, editable)
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [provider, setProvider] = useState<ProviderType>('gemini');
  const [customName, setCustomName] = useState(
    getDefaultModelNameForProvider('gemini')
  );
  const [modelId, setModelId] = useState(
    getDefaultModelIdForProvider('gemini')
  );
  const [endpointUrl, setEndpointUrl] = useState(
    PROVIDER_PRESETS.gemini.defaultEndpoint
  );
  const [rawApiKey, setRawApiKey] = useState('');
  const [showRawKey, setShowRawKey] = useState(false);
  const [storageMode, setStorageMode] =
    useState<StorageMode>('encrypted_local');
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [customHeadersJson, setCustomHeadersJson] = useState('{\n  \n}');
  const [optionalParamsJson, setOptionalParamsJson] = useState('{\n  \n}');
  const [modalityOverrides, setModalityOverrides] = useState<ModelModality[]>(
    []
  );

  // Apply presetModality when arriving from WorkspaceCompatibilityGuard "Connect a New Key"
  useEffect(() => {
    if (!presetModality) return;
    setEditingProfileId(null);
    setProvider('gemini');
    setEndpointUrl(PROVIDER_PRESETS.gemini.defaultEndpoint);
    if (presetModality === 'video') {
      setCustomName('Gemini Veo 2 Video Key');
      setModelId('veo-2.0-generate-001');
      setModalityOverrides(['video']);
    } else if (presetModality === 'voice') {
      setCustomName('Gemini 2.5 Native TTS Key');
      setModelId('gemini-2.5-flash-preview-tts');
      setModalityOverrides(['voice']);
    } else if (presetModality === 'image') {
      setCustomName('Imagen 3 Studio Key');
      setModelId('imagen-3.0-generate-002');
      setModalityOverrides(['image']);
    } else if (presetModality === 'grounding') {
      setCustomName('Gemini Grounded Search Key');
      setModelId('gemini-2.5-pro');
      setModalityOverrides(['grounding']);
    }
  }, [presetModality]);

  const toggleModalityOverride = (mod: ModelModality) => {
    setModalityOverrides((prev) =>
      prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod]
    );
  };

  // Dynamic /models discovery state
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const showModelsSkeleton = useDelayedLoading(isFetchingModels, {
    delayMs: 150,
    minShowMs: 350,
  });
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [discoveryFeedback, setDiscoveryFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Test & Save feedback
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    status: ConnectionStatus;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);

  // Unlock modal state for locked encrypted profiles
  const [unlockTargetProfile, setUnlockTargetProfile] =
    useState<UserModelProfile | null>(null);
  const [unlockPassphraseInput, setUnlockPassphraseInput] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);

  // Live Test & Ping for individual saved profiles
  const [testingSavedId, setTestingSavedId] = useState<string | null>(null);
  const [savedTestFeedback, setSavedTestFeedback] = useState<
    Record<
      string,
      {
        ok: boolean;
        message: string;
        latencyMs?: number;
        modelsCount?: number;
      }
    >
  >({});

  const handleTestSavedKey = async (profile: UserModelProfile) => {
    const unlocked = unlockedSecretsMap[profile.id];
    if (!unlocked || !unlocked.rawApiKey) {
      setUnlockTargetProfile(profile);
      setUnlockPassphraseInput('');
      setUnlockError('Please unlock this key in volatile RAM first to test live connection.');
      return;
    }

    setTestingSavedId(profile.id);
    try {
      const res = await testModelConnection({
        provider: profile.provider,
        modelId: profile.modelId,
        endpointUrl: profile.endpointUrl,
        rawApiKey: unlocked.rawApiKey,
        customHeadersJson: unlocked.customHeadersJson,
        optionalParamsJson: profile.optionalParamsJson,
      });

      setSavedTestFeedback((prev) => ({
        ...prev,
        [profile.id]: {
          ok: res.ok,
          message: res.message,
          latencyMs: res.latencyMs,
          modelsCount: res.discoveredModelsCount,
        },
      }));
    } catch (err) {
      setSavedTestFeedback((prev) => ({
        ...prev,
        [profile.id]: {
          ok: false,
          message: err instanceof Error ? err.message : 'Connection test failed.',
        },
      }));
    } finally {
      setTestingSavedId(null);
    }
  };

  const handleSelectProviderPreset = (nextProvider: ProviderType) => {
    setProvider(nextProvider);
    const preset = PROVIDER_PRESETS[nextProvider];
    setEndpointUrl(preset.defaultEndpoint);
    setCustomName(getDefaultModelNameForProvider(nextProvider));
    setModelId(getDefaultModelIdForProvider(nextProvider));
    setDiscoveredModels([]);
    setDiscoveryFeedback(null);
    setTestResult(null);
    setFormError(null);
  };

  const resetForm = () => {
    setEditingProfileId(null);
    setProvider('gemini');
    setCustomName(getDefaultModelNameForProvider('gemini'));
    setModelId(getDefaultModelIdForProvider('gemini'));
    setEndpointUrl(PROVIDER_PRESETS.gemini.defaultEndpoint);
    setRawApiKey('');
    setStorageMode('encrypted_local');
    setVaultPassphrase('');
    setCustomHeadersJson('{\n  \n}');
    setOptionalParamsJson('{\n  \n}');
    setDiscoveredModels([]);
    setDiscoveryFeedback(null);
    setTestResult(null);
    setFormError(null);
    setModalityOverrides([]);
    onClearPresetModality?.();
  };

  const handleEditProfile = (profile: UserModelProfile) => {
    const unlocked = unlockedSecretsMap[profile.id];
    setEditingProfileId(profile.id);
    setProvider(profile.provider);
    setCustomName(profile.customName);
    setModelId(profile.modelId);
    setEndpointUrl(profile.endpointUrl);
    setStorageMode(profile.storageMode);
    setRawApiKey(unlocked?.rawApiKey || '');
    setCustomHeadersJson(unlocked?.customHeadersJson || '{\n  \n}');
    setOptionalParamsJson(profile.optionalParamsJson || '{\n  \n}');
    setModalityOverrides(profile.modalityOverrides || []);
    setDiscoveredModels([]);
    setDiscoveryFeedback(null);
    setTestResult(null);
    setFormError(null);
  };

  const handleDuplicateProfile = (profile: UserModelProfile) => {
    const unlocked = unlockedSecretsMap[profile.id];
    setEditingProfileId(null);
    setProvider(profile.provider);
    setCustomName(`${profile.customName} (Copy)`);
    setModelId(profile.modelId);
    setEndpointUrl(profile.endpointUrl);
    setStorageMode(profile.storageMode);
    setRawApiKey(unlocked?.rawApiKey || '');
    setCustomHeadersJson(unlocked?.customHeadersJson || '{\n  \n}');
    setOptionalParamsJson(profile.optionalParamsJson || '{\n  \n}');
    setModalityOverrides(profile.modalityOverrides || []);
    setDiscoveredModels([]);
    setDiscoveryFeedback(null);
    setTestResult(null);
    setFormError(null);
  };

  // Validate customHeadersJson and optionalParamsJson strictly before any action
  const validateAdvancedJsonFields = (): {
    valid: boolean;
    normalizedHeaders?: string;
    normalizedParams?: string;
  } => {
    const headerCheck = validateJsonObjectString(
      customHeadersJson,
      'Custom HTTP Headers',
      true
    );
    if (!headerCheck.valid) {
      setFormError(headerCheck.error || 'Invalid Custom HTTP Headers JSON.');
      setShowAdvanced(true);
      return { valid: false };
    }

    const paramsCheck = validateJsonObjectString(
      optionalParamsJson,
      'Optional Request Body Parameters',
      false
    );
    if (!paramsCheck.valid) {
      setFormError(
        paramsCheck.error || 'Invalid Optional Request Parameters JSON.'
      );
      setShowAdvanced(true);
      return { valid: false };
    }

    return {
      valid: true,
      normalizedHeaders: headerCheck.normalized,
      normalizedParams: paramsCheck.normalized,
    };
  };

  const handleFetchModelsFromProvider = async () => {
    setFormError(null);
    setDiscoveryFeedback(null);

    if (!rawApiKey.trim() && provider !== 'custom') {
      setFormError(
        'Enter your API key first to query the provider’s live /models endpoint.'
      );
      return;
    }

    const jsonCheck = validateAdvancedJsonFields();
    if (!jsonCheck.valid) return;

    setIsFetchingModels(true);
    const res = await fetchProviderModelsList({
      provider,
      endpointUrl: endpointUrl.trim(),
      rawApiKey: rawApiKey.trim(),
      customHeadersJson: jsonCheck.normalizedHeaders,
    });
    setIsFetchingModels(false);

    setDiscoveryFeedback({ ok: res.ok, message: res.message });
    if (res.ok && res.models.length > 0) {
      setDiscoveredModels(res.models);
      if (!modelId.trim() || isPlaceholderModelText(modelId)) {
        setModelId(res.models[0]);
      }
    }
  };

  const handleTestConnection = async () => {
    setFormError(null);
    setTestResult(null);

    if (!rawApiKey.trim() && provider !== 'custom') {
      setFormError('Please enter your API key before testing the connection.');
      return;
    }
    if (!modelId.trim() || isPlaceholderModelText(modelId)) {
      setFormError(
        'Please select a model chip or enter a real Model ID (e.g., gemini-2.5-flash) before testing.'
      );
      return;
    }
    if (!endpointUrl.trim()) {
      setFormError('Endpoint URL is required.');
      setShowAdvanced(true);
      return;
    }

    const jsonCheck = validateAdvancedJsonFields();
    if (!jsonCheck.valid) return;

    setIsTesting(true);
    const res = await testModelConnection({
      provider,
      modelId: modelId.trim(),
      endpointUrl: endpointUrl.trim(),
      rawApiKey: rawApiKey.trim(),
      customHeadersJson: jsonCheck.normalizedHeaders,
      optionalParamsJson: jsonCheck.normalizedParams,
    });
    setIsTesting(false);

    if (res.discoveredModels && res.discoveredModels.length > 0) {
      setDiscoveredModels(res.discoveredModels);
      if (!modelId.trim()) {
        setModelId(res.discoveredModels[0]);
      }
    }

    setTestResult({
      ok: res.ok,
      message: res.message,
      status: res.ok ? 'connected' : 'error',
    });
  };

  const handleSaveModel = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!customName.trim()) {
      setFormError(
        'Please assign a Model Name (e.g., "Gemini 2.5 Flash" or "My Fast Coder").'
      );
      return;
    }
    if (!modelId.trim() || isPlaceholderModelText(modelId)) {
      setFormError(
        'Please pick a model chip or enter a valid model identifier (e.g., gemini-2.5-flash).'
      );
      return;
    }
    if (!endpointUrl.trim()) {
      setFormError('Please specify an Endpoint URL in Advanced options.');
      setShowAdvanced(true);
      return;
    }
    if (!rawApiKey.trim()) {
      setFormError('Please provide your API key.');
      return;
    }

    const jsonCheck = validateAdvancedJsonFields();
    if (!jsonCheck.valid) return;

    try {
      const secretBundle: DecryptedSecretBundle = {
        rawApiKey: rawApiKey.trim(),
        customHeadersJson: jsonCheck.normalizedHeaders,
      };

      let encryptedPayload = undefined;
      if (storageMode === 'encrypted_local') {
        if (
          !vaultPassphrase ||
          vaultPassphrase.length < MIN_PASSPHRASE_LENGTH
        ) {
          setFormError(
            `Please enter a Vault Passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters (derived with ${PBKDF2_ITERATIONS.toLocaleString()} PBKDF2 SHA-256 iterations) to resist offline brute-force attacks, or choose RAM-Only Session Mode.`
          );
          return;
        }
        encryptedPayload = await encryptSecretBundle(
          secretBundle,
          vaultPassphrase
        );
      }

      const id =
        editingProfileId ||
        `model_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const newProfile: UserModelProfile = {
        id,
        customName: customName.trim(),
        provider,
        modelId: modelId.trim(),
        endpointUrl: endpointUrl.trim(),
        storageMode,
        encryptedKey: encryptedPayload,
        maskedKey: maskApiKey(rawApiKey.trim()),
        status: testResult ? testResult.status : 'untested',
        createdAt: Date.now(),
        optionalParamsJson: jsonCheck.normalizedParams,
        modalityOverrides:
          modalityOverrides.length > 0 ? modalityOverrides : undefined,
      };

      onSaveProfile(newProfile, secretBundle);
      resetForm();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Failed to encrypt and save model profile.'
      );
    }
  };

  const handleAttemptUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockTargetProfile || !unlockTargetProfile.encryptedKey) return;
    setUnlockError(null);

    try {
      const decryptedBundle = await decryptSecretBundle(
        unlockTargetProfile.encryptedKey,
        unlockPassphraseInput
      );
      onUnlockSecretInMemory(unlockTargetProfile.id, decryptedBundle);
      setUnlockTargetProfile(null);
      setUnlockPassphraseInput('');
    } catch {
      setUnlockError(
        'Incorrect Vault Passphrase. AES-GCM authentication tag verification failed.'
      );
    }
  };

  const providerOrder: ProviderType[] = [
    'gemini',
    'openai',
    'anthropic',
    'openrouter',
    'custom',
  ];

  const presetChips = PROVIDER_MODEL_CHIPS[provider] || [];

  return (
    <div className="flex-1 overflow-y-auto bg-[#FFF8F3] px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Page Header (Material 3 Expressive) */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#EBD6C8]">
          <div className="space-y-1.5">
            <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#783D28]">
              Bring Your Own Key (BYOK) Vault · AES-256-GCM
            </div>
            <h1 className="font-heading font-extrabold text-[28px] sm:text-[34px] text-[#30251F] tracking-tight leading-[1.1]">
              API Keys &amp; Models
            </h1>
            <p className="text-[14px] text-[#6E584E]">
              Pick a provider, paste your API key, and choose how your key is protected on this device.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {profiles.length > 0 && (
              <M3RippleButton
                tone="warm"
                onClick={onReturnToChat}
                className="min-h-[44px] px-4 py-2.5 bg-[#FFFFFF] border border-[#EBD6C8] hover:bg-[#FFE1D0] text-[#30251F] text-[13px] font-semibold whitespace-nowrap"
              >
                Back to Chat
              </M3RippleButton>
            )}
            {onLockVault && (
              <M3RippleButton
                tone="warm"
                onClick={onLockVault}
                disabled={Object.keys(unlockedSecretsMap).length === 0}
                className="min-h-[44px] px-4 py-2.5 bg-[#FCECE1] hover:bg-[#FFE1D0] disabled:opacity-60 text-[#783D28] text-[13px] font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                title="Wipe all decrypted API keys and custom headers from volatile browser memory"
              >
                <Lock className="w-4 h-4" />
                <span className="tabular-nums">
                  {Object.keys(unlockedSecretsMap).length > 0
                    ? `Lock Vault (${Object.keys(unlockedSecretsMap).length} Unlocked)`
                    : 'Vault Locked (0 in RAM)'}
                </span>
              </M3RippleButton>
            )}
            {onOpenDataBackup && (
              <M3RippleButton
                tone="warm"
                onClick={onOpenDataBackup}
                className="min-h-[44px] px-4 py-2.5 bg-[#FFFFFF] border border-[#EBD6C8] hover:border-[#DF6842] hover:bg-[#FFF0E5] text-[#30251F] text-[13px] font-semibold inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Database className="w-4 h-4 text-[#DF6842]" />
                <span>Data &amp; Backup</span>
              </M3RippleButton>
            )}
            {!confirmPurge ? (
              <M3RippleButton
                tone="warm"
                onClick={() => setConfirmPurge(true)}
                className="min-h-[44px] px-4 py-2.5 bg-[#FBEAE5] hover:bg-[#f5d8cf] text-[#A84436] text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ShieldAlert className="w-4 h-4" />
                <span>Purge All Keys</span>
              </M3RippleButton>
            ) : (
              <div className="flex items-center gap-1.5 bg-[#FBEAE5] p-1 rounded-full border border-[#A84436]/30">
                <M3RippleButton
                  tone="light"
                  onClick={() => {
                    onPurgeAllKeys();
                    setConfirmPurge(false);
                    resetForm();
                  }}
                  className="min-h-[44px] px-3.5 py-1.5 bg-[#A84436] text-[#FFFFFF] text-[12px] font-semibold whitespace-nowrap"
                >
                  Confirm Wipe
                </M3RippleButton>
                <M3RippleButton
                  tone="warm"
                  onClick={() => setConfirmPurge(false)}
                  className="min-h-[44px] px-3.5 py-1.5 text-[#30251F] text-[12px] font-semibold whitespace-nowrap"
                >
                  Cancel
                </M3RippleButton>
              </div>
            )}
          </div>
        </div>

        {/* Main 2-Column Split on Desktop */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Connect-a-Model Configuration Card (M3 Expressive 28px) */}
          <form
            onSubmit={handleSaveModel}
            autoComplete="off"
            className="lg:col-span-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 sm:p-7 space-y-5 shadow-[0_6px_26px_rgba(48,37,31,0.04)]"
          >
            <div className="flex items-center justify-between border-b border-[#EBD6C8] pb-4">
              <div>
                <h2 className="font-heading font-extrabold text-[20px] text-[#30251F]">
                  {editingProfileId ? 'Edit Model Profile' : 'Connect a model'}
                </h2>
                <p className="text-[13px] text-[#6E584E]">
                  Select your provider, enter your API key, and pick a model preset below.
                </p>
              </div>
              {editingProfileId && (
                <span className="text-[12px] font-semibold text-[#783D28]">
                  Editing Profile
                </span>
              )}
            </div>

            {/* 1. Material 3 Expressive Connected Provider Group */}
            <div className="space-y-2">
              <label className="block text-[13px] font-semibold text-[#30251F]">
                Provider
              </label>
              <M3SegmentedGroup
                size="sm"
                options={providerOrder.map((pId) => ({
                  id: pId,
                  label:
                    pId === 'gemini'
                      ? 'Gemini'
                      : pId === 'custom'
                      ? 'Custom'
                      : PROVIDER_PRESETS[pId].label,
                }))}
                value={provider}
                onChange={handleSelectProviderPreset}
                layoutGroupId="models-provider-pill"
                ariaLabel="Select AI model provider"
              />
            </div>

            {/* 2. Model Name (prefilled from provider default, editable) & API Key */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="custom-model-name"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  Model Name
                </label>
                <input
                  id="custom-model-name"
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder='e.g., "Gemini 2.5 Flash" or "My Fast Coder"'
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-[13px] bg-[#FFFFFF] border border-[#F0DED2] text-[14px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="api-key-input"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  API Key
                </label>
                <div className="relative">
                  <input
                    id="api-key-input"
                    name="pebble-byok-token"
                    type="text"
                    value={rawApiKey}
                    onChange={(e) => setRawApiKey(e.target.value)}
                    placeholder={PROVIDER_PRESETS[provider].placeholderKey}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-form-type="other"
                    className={`w-full min-h-[44px] pl-3.5 pr-12 py-2 rounded-[13px] bg-[#FFFFFF] border border-[#F0DED2] font-mono text-[13px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842] ${
                      showRawKey ? '' : '[-webkit-text-security:disc]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowRawKey((v) => !v)}
                    className="min-w-[44px] min-h-[44px] w-11 h-11 absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#7A6459] hover:text-[#30251F] rounded-[10px] cursor-pointer"
                    aria-label={showRawKey ? 'Hide API Key' : 'Show API Key'}
                  >
                    {showRawKey ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* 3. Model Chips & Identifier */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <label
                  htmlFor="model-identifier"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  Model Selection
                </label>
                <M3RippleButton
                  type="button"
                  tone="warm"
                  morph="pill"
                  onClick={handleFetchModelsFromProvider}
                  disabled={isFetchingModels}
                  className="min-h-[40px] px-3.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#B8431A] hover:bg-[#FCECE1] hover:text-[#783D28] cursor-pointer disabled:opacity-50"
                >
                  {isFetchingModels ? (
                    <M3WavySpinner label="Fetching provider models" size="xs" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isFetchingModels ? 'Fetching models…' : 'Fetch live /models'}
                  </span>
                </M3RippleButton>
              </div>

              {isFetchingModels && (
                <M3WavyProgress label="Fetching live models from provider" />
              )}

              {/* Preset Model Chips */}
              <div className="flex flex-wrap gap-2">
                {presetChips.map((chip) => {
                  const isCurrentModel = modelId === chip.id;
                  return (
                    <M3RippleButton
                      key={chip.id}
                      type="button"
                      tone="warm"
                      morph="pill"
                      onClick={() => {
                        setModelId(chip.id);
                        setCustomName(chip.label);
                      }}
                      className={`min-h-[44px] px-4 py-1.5 rounded-full border text-[13px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isCurrentModel
                          ? 'bg-[#FFE1D0] border-[#DF6842] text-[#783D28] font-semibold'
                          : 'bg-[#FFF8F3] border-[#EBD6C8] text-[#30251F] hover:bg-[#FFF0E5]'
                      }`}
                    >
                      {isCurrentModel && <Check className="w-3.5 h-3.5 text-[#783D28]" />}
                      <span>{chip.label}</span>
                      <span className="font-mono text-[11px] text-[#7A6459]">
                        ({chip.id})
                      </span>
                    </M3RippleButton>
                  );
                })}
              </div>

              <input
                id="model-identifier"
                type="text"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder={PROVIDER_PRESETS[provider].placeholderModel}
                aria-label="Model identifier"
                className="w-full min-h-[44px] px-4 py-2 rounded-full bg-[#FFFFFF] border border-[#EBD6C8] font-mono text-[13px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
              />

              {provider === 'custom' && (
                <div className="p-3.5 rounded-[18px] bg-[#FFF2E9] border border-[#DF6842]/40 space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <label
                      htmlFor="custom-endpoint-url-inline"
                      className="block text-[12px] font-semibold text-[#30251F]"
                    >
                      Local / Custom Endpoint URL
                    </label>
                    <span className="font-mono text-[11px] text-[#783D28]">
                      Ollama / LM Studio (Same Device Only)
                    </span>
                  </div>
                  <input
                    id="custom-endpoint-url-inline"
                    type="url"
                    value={endpointUrl}
                    onChange={(e) => setEndpointUrl(e.target.value)}
                    placeholder="http://localhost:11434/v1/chat/completions"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-[13px] bg-[#FFFFFF] border border-[#EBD6C8] font-mono text-[13px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
                  />
                  <p className="text-[11.5px] text-[#783D28] leading-relaxed">
                    <strong>Custom</strong> connects directly to a local server running on this device (<code className="font-mono bg-[#FFE1D0] px-1 rounded">localhost:11434</code> or <code className="font-mono bg-[#FFE1D0] px-1 rounded">localhost:1234</code>). On a phone or without a local server, switch to <strong>Gemini</strong>, <strong>OpenAI</strong>, <strong>Anthropic</strong>, or <strong>OpenRouter</strong> above.
                  </p>
                </div>
              )}
            </div>

            {/* Live Discovered Models Skeleton while /models is fetching */}
            {showModelsSkeleton && (
              <SkeletonRegion
                label="provider model list"
                className="p-4 rounded-[22px] border border-[#EBD6C8] bg-[#FFF8F3] space-y-2.5"
              >
                <Skeleton w="w-48" h="h-3.5" radius="pill" />
                <div className="flex flex-wrap gap-2">
                  <Skeleton w="w-32" h="h-8" radius="pill" />
                  <Skeleton w="w-40" h="h-8" radius="pill" />
                  <Skeleton w="w-28" h="h-8" radius="pill" />
                  <Skeleton w="w-36" h="h-8" radius="pill" />
                </div>
              </SkeletonRegion>
            )}

            {/* Live Discovered Models Selector when /models has been fetched */}
            <AnimatePresence>
              {!showModelsSkeleton && discoveryFeedback && (
                <motion.div
                  key="discovery-feedback"
                  initial={{ opacity: 0, y: 8, scale: 0.985 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.985 }}
                  transition={M3_SPRINGS.expressiveFastSpatial}
                  className={`p-4 rounded-[22px] border text-[13px] space-y-2.5 ${
                    discoveryFeedback.ok
                      ? 'bg-[#FFF8F3] border-[#EBD6C8] text-[#30251F]'
                      : 'bg-[#FBEAE5] border-[#A84436]/25 text-[#A84436]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[12px]">
                      {discoveryFeedback.message}
                    </span>
                  </div>
                  {discoveredModels.length > 0 && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="discovered-model-select"
                        className="block text-[12px] font-medium text-[#7A6459]"
                      >
                        Select from {discoveredModels.length} live discovered models:
                      </label>
                      <M3Select
                        id="discovered-model-select"
                        value={modelId}
                        ariaLabel="Select from live discovered models"
                        options={discoveredModels.map((mId) => ({
                          value: mId,
                          label: mId,
                        }))}
                        onChange={(nextId) => setModelId(nextId)}
                      />
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* 4. Vault Passphrase / RAM-Only Choice */}
            <div className="p-4 rounded-[16px] bg-[#FFF8F3] border border-[#F0DED2] space-y-3">
              <div className="text-[13px] font-semibold text-[#30251F]">
                Key Protection on This Device
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setStorageMode('encrypted_local')}
                  className={`min-h-[44px] p-3 rounded-[13px] border text-left transition-all cursor-pointer ${
                    storageMode === 'encrypted_local'
                      ? 'bg-[#FFFFFF] border-[#DF6842] ring-1 ring-[#DF6842]'
                      : 'bg-[#FFFFFF] border-[#F0DED2] hover:bg-[#FFF0E5]'
                  }`}
                >
                  <div className="flex items-center gap-2 font-medium text-[13px] text-[#30251F]">
                    <Lock className="w-4 h-4 text-[#DF6842]" />
                    <span>AES-256-GCM Encrypted Vault</span>
                  </div>
                  <p className="text-[12px] text-[#7A6459] mt-1">
                    Saved encrypted on device with your 12+ character passphrase.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setStorageMode('memory_only')}
                  className={`min-h-[44px] p-3 rounded-[13px] border text-left transition-all cursor-pointer ${
                    storageMode === 'memory_only'
                      ? 'bg-[#FFFFFF] border-[#DF6842] ring-1 ring-[#DF6842]'
                      : 'bg-[#FFFFFF] border-[#F0DED2] hover:bg-[#FFF0E5]'
                  }`}
                >
                  <div className="flex items-center gap-2 font-medium text-[13px] text-[#30251F]">
                    <Activity className="w-4 h-4 text-[#DF6842]" />
                    <span>RAM-Only Session Mode</span>
                  </div>
                  <p className="text-[12px] text-[#7A6459] mt-1">
                    Kept in memory only and wiped when you close this tab.
                  </p>
                </button>
              </div>

              <div
                className="pebble-disclosure-grid"
                data-open={storageMode === 'encrypted_local' ? 'true' : 'false'}
              >
                <div className="pebble-disclosure-inner">
                  <div className="pt-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="vault-passphrase"
                        className="block text-[13px] font-medium text-[#30251F]"
                      >
                        Vault Passphrase (Minimum {MIN_PASSPHRASE_LENGTH} characters required)
                      </label>
                      <span
                        className={`font-mono text-[11px] ${
                          vaultPassphrase.length >= MIN_PASSPHRASE_LENGTH
                            ? 'text-[#2E6F4E]'
                            : 'text-[#7A6459]'
                        }`}
                      >
                        {vaultPassphrase.length}/{MIN_PASSPHRASE_LENGTH}+ chars
                      </span>
                    </div>
                    <input
                      id="vault-passphrase"
                      name="pebble-vault-key"
                      type="text"
                      value={vaultPassphrase}
                      onChange={(e) => setVaultPassphrase(e.target.value)}
                      disabled={storageMode !== 'encrypted_local'}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-1p-ignore="true"
                      data-lpignore="true"
                      data-form-type="other"
                      placeholder={`Enter strong passphrase (${MIN_PASSPHRASE_LENGTH}+ characters)...`}
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#F0DED2] text-[14px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842] [-webkit-text-security:disc]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Smooth Expandable "Advanced options" (Endpoint URL, Custom Headers, Request Parameters, Modality Overrides) */}
            <div className="border-t border-[#F0DED2] pt-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="w-full min-h-[44px] flex items-center justify-between py-2 text-[13px] font-semibold text-[#7A6459] hover:text-[#30251F] cursor-pointer"
              >
                <span>
                  Advanced options (Endpoint URL, Custom Headers &amp; Request Parameters)
                </span>
                <ChevronDown
                  className={`w-4 h-4 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    showAdvanced ? 'rotate-180 text-[#DF6842]' : ''
                  }`}
                />
              </button>

              <div
                className="pebble-disclosure-grid"
                data-open={showAdvanced ? 'true' : 'false'}
              >
                <div className="pebble-disclosure-inner">
                  <div className="space-y-4 pt-3 pb-1">
                    {/* Endpoint URL */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between flex-wrap gap-1">
                        <label
                          htmlFor="endpoint-url"
                          className="block text-[13px] font-medium text-[#30251F]"
                        >
                          Endpoint URL
                        </label>
                        <span className="font-mono text-[11px] text-[#7A6459]">
                          {PROVIDER_PRESETS[provider].headerHint}
                        </span>
                      </div>
                      <input
                        id="endpoint-url"
                        type="url"
                        value={endpointUrl}
                        onChange={(e) => setEndpointUrl(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-[13px] bg-[#FFFFFF] border border-[#F0DED2] font-mono text-[13px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
                      />
                      {provider === 'custom' && (
                        <div className="p-3 rounded-[12px] bg-[#FFF0E5] border border-[#DF6842]/40 text-[12px] text-[#783D28] leading-relaxed">
                          <span className="font-semibold text-[#30251F]">Local Ollama / vLLM / LM Studio Note:</span> Requests to <code className="font-mono bg-[#FFE1D0] px-1 py-0.5 rounded text-[11px]">http://localhost:...</code> execute directly from your browser to your local machine and never route through the server proxy. Ensure your local server allows browser origin access (e.g. <code className="font-mono bg-[#FFE1D0] px-1 py-0.5 rounded text-[11px]">OLLAMA_ORIGINS=* ollama serve</code>).
                        </div>
                      )}
                    </div>

                    {/* Modality Capability Overrides */}
                    <div className="p-3.5 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2] space-y-2">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div>
                          <div className="text-[13px] font-semibold text-[#30251F]">
                            Modality Overrides (Optional)
                          </div>
                          <p className="text-[11px] text-[#7A6459]">
                            Unknown or custom model IDs default to text-only unless you explicitly enable additional modalities below.
                          </p>
                        </div>
                        {presetModality && (
                          <span className="px-2.5 py-0.5 rounded-full bg-[#FFF0E5] border border-[#DF6842]/40 font-mono text-[11px] font-semibold text-[#B8431A]">
                            Pre-configured for {presetModality.toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {(
                          [
                            { id: 'image', label: 'Image Generation' },
                            { id: 'video', label: 'Video Generation (Veo)' },
                            { id: 'voice', label: 'Voice / TTS' },
                            { id: 'grounding', label: 'Web Search Grounding' },
                          ] as { id: ModelModality; label: string }[]
                        ).map((item) => {
                          const checked = modalityOverrides.includes(item.id);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => toggleModalityOverride(item.id)}
                              className={`min-h-[44px] px-3 py-1.5 rounded-[10px] border text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                                checked
                                  ? 'bg-[#FFF0E5] border-[#DF6842] text-[#30251F] font-semibold'
                                  : 'bg-[#FFFFFF] border-[#F0DED2] text-[#7A6459] hover:bg-[#FFF8F3]'
                              }`}
                            >
                              <span
                                className={`w-3.5 h-3.5 rounded-[4px] flex items-center justify-center border ${
                                  checked
                                    ? 'bg-[#F47F55] border-[#DF6842] text-[#30251F]'
                                    : 'border-[#D5C0B2] bg-white'
                                }`}
                              >
                                {checked && <Check className="w-2.5 h-2.5" />}
                              </span>
                              <span>{item.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="text-[11px] font-mono text-[#7A6459] pt-0.5">
                        Effective modalities for current settings:{' '}
                        <span className="text-[#30251F] font-semibold">
                          {getModelModalities({
                            id: 'preview',
                            customName: customName || 'Preview',
                            provider,
                            modelId,
                            endpointUrl,
                            storageMode,
                            maskedKey: '••••',
                            status: 'untested',
                            createdAt: 0,
                            modalityOverrides,
                          }).join(', ')}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="block text-[12px] font-medium text-[#7A6459]">
                          Custom HTTP Headers (JSON: Encrypted with your API key, never stored in plaintext)
                        </label>
                      </div>
                      <textarea
                        rows={3}
                        value={customHeadersJson}
                        onChange={(e) => setCustomHeadersJson(e.target.value)}
                        spellCheck={false}
                        className="w-full p-3.5 rounded-[13px] bg-[#30251F] text-[#FFF4EC] font-mono text-[13px] border border-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-[12px] font-medium text-[#7A6459]">
                        Optional Request Body Parameters (JSON: Validated before save)
                      </label>
                      <textarea
                        rows={3}
                        value={optionalParamsJson}
                        onChange={(e) => setOptionalParamsJson(e.target.value)}
                        spellCheck={false}
                        className="w-full p-3.5 rounded-[13px] bg-[#30251F] text-[#FFF4EC] font-mono text-[13px] border border-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Test Connection Result Banner */}
            {testResult && (
              <div
                className={`p-3.5 rounded-[14px] flex items-center gap-2.5 text-[13px] font-medium ${
                  testResult.ok
                    ? 'bg-[#E6F4EC] text-[#2E6F4E]'
                    : 'bg-[#FBEAE5] text-[#A84436]'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="font-mono text-[13px]">
                  {testResult.message}
                </span>
              </div>
            )}

            {/* Form Validation Error */}
            {formError && (
              <div className="p-3.5 rounded-[14px] bg-[#FBEAE5] text-[#A84436] text-[13px] flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Distinct Action Buttons: Test connection, Save model, Cancel */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-[#EBD6C8]">
              <M3RippleButton
                tone="warm"
                onClick={resetForm}
                className="min-h-[44px] px-4 py-2.5 bg-[#FFF8F3] hover:bg-[#F3E6DE] text-[#6E584E] hover:text-[#30251F] text-[14px] font-semibold"
              >
                Cancel
              </M3RippleButton>

              <M3RippleButton
                tone="warm"
                onClick={handleTestConnection}
                disabled={isTesting}
                className="min-h-[44px] px-5 py-2.5 bg-[#FCECE1] hover:bg-[#FFE1D0] text-[#783D28] text-[14px] font-semibold disabled:opacity-60"
              >
                {isTesting ? 'Testing Endpoint...' : 'Test connection'}
              </M3RippleButton>

              <M3RippleButton
                type="submit"
                tone="dark"
                className="min-h-[44px] px-6 py-2.5 bg-[#F47F55] hover:bg-[#EA7348] text-[#30251F] text-[14px] font-bold inline-flex items-center gap-2 shadow-[0_3px_12px_rgba(244,127,85,0.26)]"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>{editingProfileId ? 'Update model' : 'Save model'}</span>
              </M3RippleButton>
            </div>
          </form>

          {/* Right Column: Saved Models Organized by Provider (5 cols) */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4 shadow-[0_6px_26px_rgba(48,37,31,0.03)]">
              <div className="flex items-center justify-between">
                <h2 className="font-heading font-extrabold text-[19px] text-[#30251F]">
                  Saved Models ({profiles.length})
                </h2>
                <span className="text-[12px] text-[#6E584E]">
                  Grouped by provider
                </span>
              </div>

              {profiles.length === 0 ? (
                <div className="p-8 rounded-[16px] bg-[#FFF8F3] border border-[#F0DED2] text-center space-y-2">
                  <p className="font-heading font-semibold text-[15px] text-[#30251F]">
                    No API keys connected yet
                  </p>
                  <p className="text-[13px] text-[#7A6459]">
                    Paste your API key on the left, pick a model chip, and save your model profile.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {providerOrder.map((provKey) => {
                    const group = profiles.filter((p) => p.provider === provKey);
                    if (group.length === 0) return null;

                    return (
                      <div key={provKey} className="space-y-2.5">
                        <div className="flex items-center justify-between text-[12px] font-semibold text-[#7A6459] px-1">
                          <span>{PROVIDER_PRESETS[provKey].label}</span>
                          <span className="font-mono text-[#7A6459]">
                            {group.length}
                          </span>
                        </div>

                        <div className="space-y-2.5">
                          {group.map((profile, idx) => {
                            const isActive = profile.id === activeModelId;
                            const isUnlocked = Boolean(
                              unlockedSecretsMap[profile.id]?.rawApiKey
                            );

                            return (
                              <motion.div
                                key={profile.id}
                                initial={{ opacity: 0, y: 8 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{
                                  duration: 0.19,
                                  delay: Math.min(idx * 0.03, 0.15),
                                  ease: [0.16, 1, 0.3, 1],
                                }}
                                className={`pebble-card-lift p-4 rounded-[20px] bg-[#FFFFFF] border ${
                                  isActive
                                    ? 'border-[#DF6842] ring-1 ring-[#DF6842]'
                                    : 'border-[#F0DED2] hover:border-[#E5CFC0]'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="flex items-start gap-3 min-w-0">
                                    <ModelGeometricAvatar
                                      provider={profile.provider}
                                      isActive={isActive}
                                      size={38}
                                    />
                                    <div className="min-w-0 space-y-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-heading font-bold text-[15px] text-[#30251F] truncate">
                                          {profile.customName}
                                        </span>
                                        {isActive && (
                                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#FFE1D0] text-[#783D28]">
                                            Active
                                          </span>
                                        )}
                                      </div>

                                      <div className="font-mono text-[12px] text-[#7A6459] truncate">
                                        {profile.modelId} · {profile.maskedKey}
                                      </div>

                                      {/* Status Badges */}
                                      <div className="flex flex-wrap items-center gap-2 pt-1">
                                        {profile.status === 'connected' && (
                                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-medium bg-[#E6F4EC] text-[#2E6F4E]">
                                            <Check className="w-3 h-3" />
                                            <span>Connected</span>
                                          </span>
                                        )}
                                        {profile.status === 'error' && (
                                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-medium bg-[#FBEAE5] text-[#A84436]">
                                            <span>Error</span>
                                          </span>
                                        )}
                                        {profile.status === 'untested' && (
                                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[12px] font-medium bg-[#F3E6DE] text-[#7A6459]">
                                            <span>Saved</span>
                                          </span>
                                        )}

                                        {isUnlocked ? (
                                          <span className="inline-flex items-center gap-1 text-[12px] text-[#2E6F4E]">
                                            <Unlock className="w-3 h-3" />
                                            <span>Unlocked in RAM</span>
                                          </span>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setUnlockTargetProfile(profile);
                                              setUnlockPassphraseInput('');
                                              setUnlockError(null);
                                            }}
                                            className="min-h-[44px] px-2 inline-flex items-center gap-1 text-[12px] font-semibold text-[#B8431A] hover:text-[#783D28] underline cursor-pointer"
                                          >
                                            <Lock className="w-3 h-3" />
                                            <span>Locked · Click to Unlock</span>
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Edit, Duplicate, Delete Actions (44x44px hit areas) */}
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleEditProfile(profile)}
                                      className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-[10px] flex items-center justify-center text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFF0E5] transition-colors cursor-pointer"
                                      title="Edit Model"
                                      aria-label={`Edit ${profile.customName}`}
                                    >
                                      <Edit3 className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDuplicateProfile(profile)
                                      }
                                      className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-[10px] flex items-center justify-center text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFF0E5] transition-colors cursor-pointer"
                                      title="Duplicate Model"
                                      aria-label={`Duplicate ${profile.customName}`}
                                    >
                                      <Copy className="w-4 h-4" />
                                    </button>
                                    <M3RippleButton
                                      type="button"
                                      tone="warm"
                                      morph="pill"
                                      onClick={() =>
                                        onDeleteProfile(profile.id)
                                      }
                                      className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-full flex items-center justify-center text-[#A84436] hover:bg-[#FBEAE5] transition-colors cursor-pointer"
                                      title="Delete Model"
                                      ariaLabel={`Delete ${profile.customName}`}
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </M3RippleButton>
                                  </div>
                                </div>

                                {/* Test Connection & Ping Action Row */}
                                <div className="mt-3 pt-2.5 border-t border-[#EBD6C8] flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <M3RippleButton
                                      type="button"
                                      tone="warm"
                                      morph="pill"
                                      onClick={() => handleTestSavedKey(profile)}
                                      disabled={testingSavedId === profile.id}
                                      className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#FFF0E5] hover:bg-[#FFE1D0] text-[#783D28] text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                                      title="Test live connection, latency & balance"
                                    >
                                      {testingSavedId === profile.id ? (
                                        <M3WavySpinner label="Testing connection" size="xs" />
                                      ) : (
                                        <RefreshCw className="w-3.5 h-3.5 text-[#DF6842]" />
                                      )}
                                      <span>
                                        {testingSavedId === profile.id
                                          ? 'Testing...'
                                          : 'Test Connection & Ping'}
                                      </span>
                                    </M3RippleButton>

                                    {savedTestFeedback[profile.id] && (
                                      <span
                                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-medium ${
                                          savedTestFeedback[profile.id].ok
                                            ? 'bg-[#E6F4EC] text-[#2E6F4E]'
                                            : 'bg-[#FBEAE5] text-[#A84436]'
                                        }`}
                                        title={savedTestFeedback[profile.id].message}
                                      >
                                        {savedTestFeedback[profile.id].ok ? (
                                          <>
                                            <span>
                                              {savedTestFeedback[profile.id].latencyMs} ms
                                            </span>
                                            {savedTestFeedback[profile.id].modelsCount !==
                                              undefined && (
                                              <span>
                                                · {savedTestFeedback[profile.id].modelsCount} models
                                              </span>
                                            )}
                                          </>
                                        ) : (
                                          <span>Failed</span>
                                        )}
                                      </span>
                                    )}
                                  </div>

                                    {!isActive && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onSelectActiveModel(profile.id)
                                        }
                                        className="min-h-[44px] px-2 text-[13px] font-semibold text-[#B8431A] hover:text-[#783D28] cursor-pointer"
                                      >
                                        Use as Active Model →
                                      </button>
                                    )}
                                  </div>
                                </motion.div>
                              );
                            })}
                          </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Vault Security & Workspace Data Controls */}
            <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-6 space-y-4 shadow-[0_6px_26px_rgba(48,37,31,0.03)]">
              <div className="space-y-1">
                <h2 className="font-heading font-extrabold text-[18px] text-[#30251F]">
                  Vault Security &amp; Workspace Data
                </h2>
                <p className="text-[13px] text-[#6E584E]">
                  Decrypted keys reside strictly in volatile browser RAM and auto-lock after 15 minutes of inactivity.
                </p>
              </div>

              <div className="space-y-2.5 pt-1">
                {onLockVault && (
                  <M3RippleButton
                    tone="warm"
                    onClick={onLockVault}
                    disabled={Object.keys(unlockedSecretsMap).length === 0}
                    className="w-full min-h-[46px] px-4 py-2.5 bg-[#FCECE1] hover:bg-[#FFE1D0] disabled:opacity-60 text-[#783D28] text-[13px] font-semibold flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <Lock className="w-4 h-4" />
                      <span>Lock Memory Vault</span>
                    </span>
                    <span className="text-[12px] font-mono tabular-nums text-[#783D28]">
                      {Object.keys(unlockedSecretsMap).length} Unlocked in RAM
                    </span>
                  </M3RippleButton>
                )}

                {onOpenDataBackup && (
                  <M3RippleButton
                    tone="warm"
                    morph="none"
                    onClick={onOpenDataBackup}
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-[18px] bg-[#FFF8F3] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] text-[13px] font-semibold flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      <Database className="w-4 h-4 text-[#DF6842] shrink-0" />
                      <span>Workspace Data &amp; Backup</span>
                    </span>
                    <span className="text-[11px] font-mono text-[#6E584E] whitespace-nowrap shrink-0">
                      Export / Import
                    </span>
                  </M3RippleButton>
                )}
              </div>

              {onOpenPrivacyGuarantee && (
                <div className="pt-3 border-t border-[#EBD6C8] flex flex-col gap-1.5">
                  <span className="text-[12px] font-mono text-[#6E584E]">
                    AES-256-GCM · 600,000 PBKDF2 iterations
                  </span>
                  <button
                    type="button"
                    onClick={onOpenPrivacyGuarantee}
                    className="self-start min-h-[36px] inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#783D28] hover:text-[#30251F] hover:underline transition-colors cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#DF6842] shrink-0" />
                    <span>Privacy &amp; Zero-Trust Guarantee</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Passphrase Unlock Modal for Encrypted Profiles (M3 Expressive Dialog) */}
      <AnimatePresence>
        {unlockTargetProfile && (
          <motion.div
            key="vault-profile-unlock-modal"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={M3_SPRINGS.expressiveFastEffects}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#30251F]/40 backdrop-blur-[2px]"
            role="dialog"
            aria-modal="true"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.92, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 8 }}
              transition={M3_SPRINGS.expressiveDefaultSpatial}
              onSubmit={handleAttemptUnlock}
              className="w-full max-w-md rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] p-6 space-y-4 shadow-[0_24px_60px_rgba(48,37,31,0.22)]"
            >
              <div className="flex items-center gap-3">
                <M3ExpressiveShapeBadge isActive className="w-11 h-11 bg-[#FFE1D0]">
                  <Lock className="w-5 h-5 text-[#783D28]" />
                </M3ExpressiveShapeBadge>
                <div>
                  <h3 className="font-heading font-extrabold text-[18px] text-[#30251F]">
                    Unlock &ldquo;{unlockTargetProfile.customName}&rdquo;
                  </h3>
                  <p className="text-[13px] text-[#6E584E]">
                    Enter your Vault Passphrase to decrypt this AES-256-GCM key &amp; custom headers into volatile RAM.
                  </p>
                </div>
              </div>

              <input
                type="password"
                value={unlockPassphraseInput}
                onChange={(e) => setUnlockPassphraseInput(e.target.value)}
                placeholder="Enter Vault Passphrase (12+ chars)..."
                autoFocus
                className="w-full min-h-[46px] px-4 py-2 rounded-[16px] bg-[#FFFFFF] border border-[#EBD6C8] text-[14px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
              />

              {unlockError && (
                <p className="text-[13px] text-[#A84436] bg-[#FBEAE5] px-3.5 py-2.5 rounded-[14px]">
                  {unlockError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <M3RippleButton
                  tone="warm"
                  onClick={() => setUnlockTargetProfile(null)}
                  className="min-h-[44px] px-4 py-2 text-[13px] font-semibold text-[#6E584E] hover:bg-[#FCECE1]"
                >
                  Cancel
                </M3RippleButton>
                <M3RippleButton
                  type="submit"
                  tone="dark"
                  className="min-h-[44px] px-5 py-2 bg-[#F47F55] hover:bg-[#EA7348] text-[#30251F] text-[14px] font-bold shadow-xs"
                >
                  Decrypt &amp; Unlock
                </M3RippleButton>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
