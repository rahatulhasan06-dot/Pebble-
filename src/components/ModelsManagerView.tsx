'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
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
  HardDrive,
} from 'lucide-react';
import {
  ApiFormat,
  StorageMode,
  UserModelProfile,
  ConnectionStatus,
  DecryptedSecretBundle,
  ModelModality,
} from '@/lib/types';
import {
  detectApiFormat,
  detectApiFormatWithMeta,
  classifyEndpointTransport,
  inferProviderType,
  getApiFormatDisplayLabel,
  extractEndpointHostname,
  isLocalhostEndpointUrl,
} from '@/lib/universal-provider';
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
  createServerVaultConnection,
  getOrCreateClientPrincipalId,
  ConnectionTestDiagnostics,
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

function isPlaceholderModelText(val: string): boolean {
  return /^fetch models\b/i.test(val.trim());
}

function hasCustomHeaderEntries(jsonStr?: string): boolean {
  if (!jsonStr || !jsonStr.trim()) return false;
  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return false;
    }
    return Object.entries(parsed).some(
      ([k, v]) => k.trim().length > 0 && typeof v === 'string' && v.trim().length > 0
    );
  } catch {
    return false;
  }
}

function getDetectionSourceShortLabel(
  source: ConnectionTestDiagnostics['protocolSource']
): string {
  switch (source) {
    case 'manual':
      return 'Manual';
    case 'official_host':
      return 'Auto · Official Host';
    case 'endpoint_pattern':
      return 'Auto · URL Pattern';
    case 'provider_hint':
      return 'Auto · Provider';
    default:
      return 'Auto · Fallback';
  }
}

export function ModelsManagerView({
  profiles,
  activeModelId,
  unlockedSecretsMap,
  currentUserId,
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
  currentUserId?: string | null;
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
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [endpointUrl, setEndpointUrl] = useState('');
  const [rawApiKey, setRawApiKey] = useState('');
  const [showRawKey, setShowRawKey] = useState(false);
  const [modelId, setModelId] = useState('');
  const [customName, setCustomName] = useState('');

  // Advanced options (all optional)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [apiFormat, setApiFormat] = useState<ApiFormat>('auto');
  const [storageMode, setStorageMode] =
    useState<StorageMode>('local_unencrypted');
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [customHeadersJson, setCustomHeadersJson] = useState('{\n  \n}');
  const [optionalParamsJson, setOptionalParamsJson] = useState('{\n  \n}');
  const [modalityOverrides, setModalityOverrides] = useState<ModelModality[]>(
    []
  );

  // Derived wire format & transport mode from current Endpoint URL
  const formatDetection = useMemo(
    () => detectApiFormatWithMeta(endpointUrl, apiFormat),
    [endpointUrl, apiFormat]
  );
  const resolvedFormat = formatDetection.format;
  const inferredProvider = useMemo(
    () => inferProviderType(endpointUrl, apiFormat),
    [endpointUrl, apiFormat]
  );
  const transportInfo = useMemo(
    () => classifyEndpointTransport(endpointUrl),
    [endpointUrl]
  );
  const isLocalEndpoint =
    transportInfo.kind === 'local_loopback' ||
    transportInfo.kind === 'local_lan';
  const hasCustomHeaders = useMemo(
    () => hasCustomHeaderEntries(customHeadersJson),
    [customHeadersJson]
  );
  const editingExistingServerVaultProfile = useMemo(() => {
    if (!editingProfileId) return null;
    const found = profiles.find((p) => p.id === editingProfileId);
    return found && found.storageMode === 'server_vault' && found.connectionId
      ? found
      : null;
  }, [editingProfileId, profiles]);
  const isKeyOptional =
    isLocalEndpoint ||
    hasCustomHeaders ||
    (storageMode === 'server_vault' && Boolean(editingExistingServerVaultProfile));

  // Apply presetModality when arriving from WorkspaceCompatibilityGuard
  useEffect(() => {
    if (!presetModality) return;
    setEditingProfileId(null);
    setEndpointUrl('https://generativelanguage.googleapis.com/v1beta/models');
    setApiFormat('auto');
    if (presetModality === 'video') {
      setCustomName('Veo 2 Video');
      setModelId('veo-2.0-generate-001');
      setModalityOverrides(['video']);
    } else if (presetModality === 'voice') {
      setCustomName('Native TTS Voice');
      setModelId('gemini-2.5-flash-preview-tts');
      setModalityOverrides(['voice']);
    } else if (presetModality === 'image') {
      setCustomName('Imagen 3 Studio');
      setModelId('imagen-3.0-generate-002');
      setModalityOverrides(['image']);
    } else if (presetModality === 'grounding') {
      setCustomName('Grounded Search Model');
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
    diagnostics?: ConnectionTestDiagnostics;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);

  // Unlock modal state for passphrase-protected profiles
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

  const protectedUnlockedCount = useMemo(
    () =>
      profiles.filter(
        (p) =>
          (p.storageMode === 'encrypted_local' ||
            p.storageMode === 'memory_only') &&
          Boolean(unlockedSecretsMap[p.id]?.rawApiKey)
      ).length,
    [profiles, unlockedSecretsMap]
  );

  const handleTestSavedKey = async (profile: UserModelProfile) => {
    const isServerVault =
      profile.storageMode === 'server_vault' && Boolean(profile.connectionId);
    const secret =
      unlockedSecretsMap[profile.id] ||
      (profile.storageMode === 'local_unencrypted'
        ? profile.localSecretBundle
        : undefined);
    const profileTransport = classifyEndpointTransport(profile.endpointUrl);
    const localProfile =
      profileTransport.kind === 'local_loopback' ||
      profileTransport.kind === 'local_lan';
    const profileHasCustomHeaders = hasCustomHeaderEntries(
      secret?.customHeadersJson
    );

    if (
      !isServerVault &&
      (!secret || (!secret.rawApiKey && !profileHasCustomHeaders)) &&
      !localProfile
    ) {
      setUnlockTargetProfile(profile);
      setUnlockPassphraseInput('');
      setUnlockError(
        'Unlock this passphrase-protected key first to run a live connection test.'
      );
      return;
    }

    setTestingSavedId(profile.id);
    try {
      const principalId = getOrCreateClientPrincipalId(currentUserId);
      const res = await testModelConnection({
        provider: profile.provider,
        apiFormat: profile.apiFormat,
        modelId: profile.modelId,
        endpointUrl: profile.endpointUrl,
        rawApiKey: isServerVault ? '' : secret?.rawApiKey || '',
        connectionId: isServerVault ? profile.connectionId : undefined,
        userId: isServerVault ? principalId : undefined,
        customHeadersJson: secret?.customHeadersJson,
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
          message:
            err instanceof Error ? err.message : 'Connection test failed.',
        },
      }));
    } finally {
      setTestingSavedId(null);
    }
  };

  const resetForm = () => {
    setEditingProfileId(null);
    setEndpointUrl('');
    setRawApiKey('');
    setModelId('');
    setCustomName('');
    setApiFormat('auto');
    setStorageMode('local_unencrypted');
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
    const secret =
      unlockedSecretsMap[profile.id] ||
      (profile.storageMode === 'local_unencrypted'
        ? profile.localSecretBundle
        : undefined);
    setEditingProfileId(profile.id);
    setEndpointUrl(profile.endpointUrl);
    setCustomName(profile.customName);
    setModelId(profile.modelId);
    setApiFormat(profile.apiFormat || 'auto');
    setStorageMode(profile.storageMode);
    setRawApiKey(secret?.rawApiKey || '');
    setCustomHeadersJson(secret?.customHeadersJson || '{\n  \n}');
    setOptionalParamsJson(profile.optionalParamsJson || '{\n  \n}');
    setModalityOverrides(profile.modalityOverrides || []);
    setVaultPassphrase('');
    setDiscoveredModels([]);
    setDiscoveryFeedback(null);
    setTestResult(null);
    setFormError(null);
    if (
      profile.storageMode !== 'local_unencrypted' ||
      (profile.apiFormat && profile.apiFormat !== 'auto')
    ) {
      setShowAdvanced(true);
    }
  };

  const handleDuplicateProfile = (profile: UserModelProfile) => {
    const secret =
      unlockedSecretsMap[profile.id] ||
      (profile.storageMode === 'local_unencrypted'
        ? profile.localSecretBundle
        : undefined);
    setEditingProfileId(null);
    setEndpointUrl(profile.endpointUrl);
    setCustomName(`${profile.customName} (Copy)`);
    setModelId(profile.modelId);
    setApiFormat(profile.apiFormat || 'auto');
    setStorageMode(profile.storageMode);
    setRawApiKey(secret?.rawApiKey || '');
    setCustomHeadersJson(secret?.customHeadersJson || '{\n  \n}');
    setOptionalParamsJson(profile.optionalParamsJson || '{\n  \n}');
    setModalityOverrides(profile.modalityOverrides || []);
    setVaultPassphrase('');
    setDiscoveredModels([]);
    setDiscoveryFeedback(null);
    setTestResult(null);
    setFormError(null);
  };

  const validateEndpointField = (): boolean => {
    const trimmed = endpointUrl.trim();
    if (!trimmed) {
      setFormError(
        'Enter your Endpoint / Base URL (for example, https://api.openai.com/v1 or https://generativelanguage.googleapis.com/v1beta/models).'
      );
      return false;
    }
    const check = classifyEndpointTransport(trimmed);
    if (check.kind === 'invalid') {
      setFormError(
        check.diagnosticHint ||
          'Enter a valid URL starting with https:// (or http://localhost:... / local network address for local servers).'
      );
      return false;
    }
    return true;
  };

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
      'Extra Request Body Parameters',
      false
    );
    if (!paramsCheck.valid) {
      setFormError(
        paramsCheck.error || 'Invalid Extra Request Body Parameters JSON.'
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

    if (!validateEndpointField()) return;
    if (!rawApiKey.trim() && !isKeyOptional) {
      setFormError(
        'Enter your API key (or configure custom auth headers in Advanced) to query the endpoint’s /models list.'
      );
      return;
    }

    const jsonCheck = validateAdvancedJsonFields();
    if (!jsonCheck.valid) return;

    setIsFetchingModels(true);
    const principalId = getOrCreateClientPrincipalId(currentUserId);
    const res = await fetchProviderModelsList({
      provider: inferredProvider,
      apiFormat,
      endpointUrl: endpointUrl.trim(),
      rawApiKey: rawApiKey.trim(),
      connectionId:
        !rawApiKey.trim() && editingExistingServerVaultProfile?.connectionId
          ? editingExistingServerVaultProfile.connectionId
          : undefined,
      userId:
        !rawApiKey.trim() && editingExistingServerVaultProfile?.connectionId
          ? principalId
          : undefined,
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

    if (!validateEndpointField()) return;
    if (!rawApiKey.trim() && !isKeyOptional) {
      setFormError(
        'Enter your API key (or configure custom auth headers in Advanced) before testing the connection.'
      );
      return;
    }
    if (!modelId.trim() || isPlaceholderModelText(modelId)) {
      setFormError(
        'Enter a Model ID (or click Fetch Models above) before testing the connection.'
      );
      return;
    }

    const jsonCheck = validateAdvancedJsonFields();
    if (!jsonCheck.valid) return;

    setIsTesting(true);
    const principalId = getOrCreateClientPrincipalId(currentUserId);
    const res = await testModelConnection({
      provider: inferredProvider,
      apiFormat,
      modelId: modelId.trim(),
      endpointUrl: endpointUrl.trim(),
      rawApiKey: rawApiKey.trim(),
      connectionId:
        !rawApiKey.trim() && editingExistingServerVaultProfile?.connectionId
          ? editingExistingServerVaultProfile.connectionId
          : undefined,
      userId:
        !rawApiKey.trim() && editingExistingServerVaultProfile?.connectionId
          ? principalId
          : undefined,
      customHeadersJson: jsonCheck.normalizedHeaders,
      optionalParamsJson: jsonCheck.normalizedParams,
    });
    setIsTesting(false);

    if (res.discoveredModels && res.discoveredModels.length > 0) {
      setDiscoveredModels(res.discoveredModels);
    }

    setTestResult({
      ok: res.ok,
      message: res.message,
      status: res.ok ? 'connected' : 'error',
      diagnostics: res.diagnostics,
    });
  };

  const handleSaveModel = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!validateEndpointField()) return;
    if (!rawApiKey.trim() && !isKeyOptional) {
      setFormError(
        'Enter your API key (or configure custom auth headers in Advanced).'
      );
      return;
    }
    if (!modelId.trim() || isPlaceholderModelText(modelId)) {
      setFormError(
        'Enter a valid Model ID (or click Fetch Models to pick one).'
      );
      return;
    }

    const jsonCheck = validateAdvancedJsonFields();
    if (!jsonCheck.valid) return;

    try {
      const cleanKey = rawApiKey.trim();
      const id =
        editingProfileId ||
        `model_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const resolvedDisplayName = customName.trim() || modelId.trim();

      let encryptedPayload = undefined;
      let resolvedConnectionId: string | undefined = undefined;
      let resolvedMaskedKey = cleanKey
        ? maskApiKey(cleanKey)
        : isLocalEndpoint
        ? 'No key (local)'
        : 'Custom header auth';

      if (storageMode === 'server_vault') {
        if (isLocalEndpoint) {
          setShowAdvanced(true);
          setFormError(
            'Server Virtual Key (Topology 3) is designed for public HTTPS providers routed through the server gateway. For localhost/LAN servers, use "Remember on Device".'
          );
          return;
        }
        if (cleanKey) {
          const virtualConn = await createServerVaultConnection({
            userId: currentUserId,
            provider: inferredProvider,
            label: resolvedDisplayName,
            apiKey: cleanKey,
            defaultModel: modelId.trim(),
            endpointUrl: endpointUrl.trim(),
            customHeadersJson: jsonCheck.normalizedHeaders,
            connectionId: editingExistingServerVaultProfile?.connectionId,
          });
          resolvedConnectionId = virtualConn.connectionId;
          resolvedMaskedKey = virtualConn.maskedHint;
        } else if (editingExistingServerVaultProfile?.connectionId) {
          resolvedConnectionId = editingExistingServerVaultProfile.connectionId;
          resolvedMaskedKey = editingExistingServerVaultProfile.maskedKey;
        } else {
          setFormError(
            'Enter your API key to store it in the Server Virtual Key Vault (Topology 3).'
          );
          return;
        }
      } else if (storageMode === 'encrypted_local') {
        if (
          !vaultPassphrase ||
          vaultPassphrase.length < MIN_PASSPHRASE_LENGTH
        ) {
          setShowAdvanced(true);
          setFormError(
            `Enter a Vault Passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters (${PBKDF2_ITERATIONS.toLocaleString()} PBKDF2 iterations), or keep the default "Remember on This Device" option in Advanced.`
          );
          return;
        }
        encryptedPayload = await encryptSecretBundle(
          {
            rawApiKey: cleanKey,
            customHeadersJson: jsonCheck.normalizedHeaders,
          },
          vaultPassphrase
        );
      }

      // In Topology 3 (server_vault), the browser NEVER keeps the raw API key in memory or localStorage
      const secretBundle: DecryptedSecretBundle = {
        rawApiKey: storageMode === 'server_vault' ? '' : cleanKey,
        customHeadersJson: jsonCheck.normalizedHeaders,
      };

      const newProfile: UserModelProfile = {
        id,
        customName: resolvedDisplayName,
        provider: inferredProvider,
        apiFormat,
        modelId: modelId.trim(),
        endpointUrl: endpointUrl.trim(),
        storageMode,
        connectionId:
          storageMode === 'server_vault' ? resolvedConnectionId : undefined,
        encryptedKey:
          storageMode === 'encrypted_local' ? encryptedPayload : undefined,
        localSecretBundle:
          storageMode === 'local_unencrypted' ? secretBundle : undefined,
        maskedKey: resolvedMaskedKey,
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
          : 'Failed to save model profile.'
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
        'Incorrect Vault Passphrase. Could not decrypt this saved key.'
      );
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#FFF8F3] px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-[#EBD6C8]">
          <div className="space-y-1.5">
            <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#783D28]">
              Universal Bring-Your-Own-Key (BYOK)
            </div>
            <h1 className="font-heading font-extrabold text-[28px] sm:text-[34px] text-[#30251F] tracking-tight leading-[1.1]">
              API Keys &amp; Models
            </h1>
            <p className="text-[14px] text-[#6E584E]">
              Connect any public HTTPS AI API or local server with one universal form.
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
            {onLockVault && protectedUnlockedCount > 0 && (
              <M3RippleButton
                tone="warm"
                onClick={onLockVault}
                className="min-h-[44px] px-4 py-2.5 bg-[#FCECE1] hover:bg-[#FFE1D0] text-[#783D28] text-[13px] font-semibold inline-flex items-center gap-2 whitespace-nowrap"
                title="Wipe passphrase-protected & session keys from browser memory"
              >
                <Lock className="w-4 h-4" />
                <span className="tabular-nums">
                  Lock Vault ({protectedUnlockedCount})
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
                className="min-h-[44px] px-4 py-2.5 rounded-[12px] bg-[#FBEAE5] hover:bg-[#f5d8cf] text-[#A84436] text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ShieldAlert className="w-4 h-4" />
                <span>Purge All Keys</span>
              </M3RippleButton>
            ) : (
              <div className="flex items-center gap-1.5 bg-[#FBEAE5] p-1 rounded-[12px] border border-[#A84436]/30">
                <M3RippleButton
                  tone="light"
                  onClick={() => {
                    onPurgeAllKeys();
                    setConfirmPurge(false);
                    resetForm();
                  }}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-[8px] bg-[#A84436] text-[#FFFFFF] text-[12px] font-semibold whitespace-nowrap"
                >
                  Confirm Wipe
                </M3RippleButton>
                <M3RippleButton
                  tone="warm"
                  onClick={() => setConfirmPurge(false)}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-[8px] text-[#30251F] text-[12px] font-semibold whitespace-nowrap"
                >
                  Cancel
                </M3RippleButton>
              </div>
            )}
          </div>
        </div>

        {/* Main 2-Column Split on Desktop */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Universal Single-Form API Connection Card (outer 28px - 20px p-5 = 12px direct inputs/buttons; 16px sub-panels) */}
          <form
            onSubmit={handleSaveModel}
            autoComplete="off"
            className="lg:col-span-7 rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 sm:p-6 space-y-5 shadow-[0_6px_26px_rgba(48,37,31,0.04)]"
          >
            <div className="flex items-center justify-between border-b border-[#EBD6C8] pb-4 gap-3">
              <div>
                <h2 className="font-heading font-extrabold text-[20px] text-[#30251F]">
                  {editingProfileId ? 'Edit Model Connection' : 'Connect an API'}
                </h2>
                <p className="text-[13px] text-[#6E584E]">
                  Paste your endpoint URL, API key, and model ID. Protocol and paths are detected automatically.
                </p>
              </div>
              {editingProfileId && (
                <span className="text-[12px] font-semibold text-[#783D28] shrink-0">
                  Editing
                </span>
              )}
            </div>

            {/* 1. Endpoint / Base URL */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <label
                  htmlFor="endpoint-url"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  Endpoint / Base URL
                </label>
                {endpointUrl.trim().length > 0 && (
                  <span className="font-mono text-[11px] font-medium text-[#783D28]">
                    {getDetectionSourceShortLabel(formatDetection.source)}:{' '}
                    {getApiFormatDisplayLabel(resolvedFormat)} ·{' '}
                    {transportInfo.kind === 'local_loopback'
                      ? 'Local Direct'
                      : transportInfo.kind === 'local_lan'
                      ? 'LAN Direct'
                      : 'Server Relay'}
                  </span>
                )}
              </div>
              <input
                id="endpoint-url"
                type="url"
                value={endpointUrl}
                onChange={(e) => {
                  setEndpointUrl(e.target.value);
                  setTestResult(null);
                }}
                placeholder="https://api.openai.com/v1 or https://generativelanguage.googleapis.com/v1beta/models"
                autoComplete="off"
                spellCheck={false}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] font-mono text-[13px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
              />
              <p className="text-[12px] text-[#6E584E] leading-relaxed">
                Accepts any public HTTPS base URL (OpenAI-compatible, Gemini, Anthropic, OpenRouter, DeepSeek, Groq, proxies) or <code className="font-mono text-[11px] bg-[#FFF0E5] px-1 py-0.5 rounded-[4px]">http://localhost:...</code> for local models.
              </p>
            </div>

            {/* 2. API Key (outer input 12px - 4px inset = 8px eye button) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between flex-wrap gap-1">
                <label
                  htmlFor="api-key-input"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  {isLocalEndpoint
                    ? 'API Key (Optional for local server)'
                    : hasCustomHeaders
                    ? 'API Key (Optional — custom headers set)'
                    : 'API Key'}
                </label>
                <span className="text-[11px] text-[#7A6459]">
                  {storageMode === 'server_vault'
                    ? 'Server Virtual Key (Topology 3)'
                    : storageMode === 'encrypted_local'
                    ? 'AES-256-GCM Vault'
                    : storageMode === 'memory_only'
                    ? 'Session-only (RAM)'
                    : 'Saved on this device'}
                </span>
              </div>
              <div className="relative">
                <input
                  id="api-key-input"
                  name="pebble-byok-token"
                  type="text"
                  value={rawApiKey}
                  onChange={(e) => setRawApiKey(e.target.value)}
                  placeholder={
                    isLocalEndpoint
                      ? 'Optional for local server (leave blank if unused)'
                      : storageMode === 'server_vault' &&
                        editingExistingServerVaultProfile
                      ? `Stored in Server Vault (${editingExistingServerVaultProfile.maskedKey}) — enter a new key to rotate`
                      : 'Paste your API key (sk-..., AIza..., etc.)'
                  }
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-form-type="other"
                  className={`w-full min-h-[44px] pl-3.5 pr-12 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] font-mono text-[13px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842] ${
                    showRawKey ? '' : '[-webkit-text-security:disc]'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowRawKey((v) => !v)}
                  className="min-w-[36px] min-h-[36px] w-9 h-9 absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFF0E5] rounded-[8px] cursor-pointer"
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

            {/* 3. Model ID + Fetch Models */}
            <div className="space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <label
                  htmlFor="model-identifier"
                  className="block text-[13px] font-semibold text-[#30251F]"
                >
                  Model ID
                </label>
                <M3RippleButton
                  type="button"
                  tone="warm"
                  morph="pill"
                  onClick={handleFetchModelsFromProvider}
                  disabled={isFetchingModels}
                  className="min-h-[38px] px-3.5 rounded-[10px] inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#B8431A] hover:bg-[#FCECE1] hover:text-[#783D28] cursor-pointer disabled:opacity-50"
                >
                  {isFetchingModels ? (
                    <M3WavySpinner label="Fetching models" size="xs" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isFetchingModels ? 'Fetching models…' : 'Fetch Models'}
                  </span>
                </M3RippleButton>
              </div>

              {isFetchingModels && (
                <M3WavyProgress label="Fetching available models from endpoint" />
              )}

              <input
                id="model-identifier"
                type="text"
                value={modelId}
                onChange={(e) => setModelId(e.target.value)}
                placeholder="e.g. gpt-4o, gemini-2.5-flash, claude-3-7-sonnet-20250219, deepseek-chat"
                aria-label="Model ID"
                autoComplete="off"
                spellCheck={false}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] font-mono text-[13px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
              />
            </div>

            {/* Live Discovered Models Skeleton */}
            {showModelsSkeleton && (
              <SkeletonRegion
                label="endpoint model list"
                className="p-3.5 rounded-[16px] border border-[#EBD6C8] bg-[#FFF8F3] space-y-2.5"
              >
                <Skeleton w="w-48" h="h-3.5" radius={6} />
                <div className="flex flex-wrap gap-2">
                  <Skeleton w="w-32" h="h-8" radius={10} />
                  <Skeleton w="w-40" h="h-8" radius={10} />
                  <Skeleton w="w-28" h="h-8" radius={10} />
                </div>
              </SkeletonRegion>
            )}

            {/* Live Discovered Models Dropdown (sub-panel 16px - 12px = 10px..12px inner) */}
            <AnimatePresence>
              {!showModelsSkeleton && discoveryFeedback && (
                <motion.div
                  key="discovery-feedback"
                  initial={{ opacity: 0, y: 8, scale: 0.985 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.985 }}
                  transition={M3_SPRINGS.expressiveFastSpatial}
                  className={`p-3.5 rounded-[16px] border text-[13px] space-y-2.5 ${
                    discoveryFeedback.ok
                      ? 'bg-[#FFF8F3] border-[#EBD6C8] text-[#30251F]'
                      : 'bg-[#FBEAE5] border-[#A84436]/25 text-[#A84436]'
                  }`}
                >
                  <div className="font-mono text-[12px]">
                    {discoveryFeedback.message}
                  </div>
                  {discoveredModels.length > 0 && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="discovered-model-select"
                        className="block text-[12px] font-medium text-[#7A6459]"
                      >
                        Choose from {discoveredModels.length} discovered models:
                      </label>
                      <M3Select
                        id="discovered-model-select"
                        value={modelId}
                        ariaLabel="Choose from discovered models"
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

            {/* 4. Display Name (Optional) */}
            <div className="space-y-1.5">
              <label
                htmlFor="custom-model-name"
                className="block text-[13px] font-semibold text-[#30251F]"
              >
                Display Name <span className="font-normal text-[#7A6459]">(Optional)</span>
              </label>
              <input
                id="custom-model-name"
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Defaults to Model ID if left blank"
                autoComplete="off"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] text-[14px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
              />
            </div>

            {/* Collapsed Advanced Section (API Format Override, Optional Key Protection, Headers, Params, Modalities) */}
            <div className="border-t border-[#F0DED2] pt-3">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                aria-expanded={showAdvanced}
                className="w-full min-h-[44px] flex items-center justify-between py-2 text-[13px] font-semibold text-[#6E584E] hover:text-[#30251F] cursor-pointer"
              >
                <span>
                  Advanced (API Format, Optional Key Protection, Headers &amp; Parameters)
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
                  <div className="space-y-5 pt-3 pb-1">
                    {/* API Format Override */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between flex-wrap gap-1">
                        <label className="block text-[13px] font-semibold text-[#30251F]">
                          API Format
                        </label>
                        <span className="font-mono text-[11px] text-[#7A6459]">
                          Active: {getApiFormatDisplayLabel(resolvedFormat)}
                        </span>
                      </div>
                      <M3SegmentedGroup
                        size="sm"
                        options={[
                          { id: 'auto' as ApiFormat, label: 'Auto-detect' },
                          { id: 'openai' as ApiFormat, label: 'OpenAI' },
                          { id: 'gemini' as ApiFormat, label: 'Gemini' },
                          { id: 'anthropic' as ApiFormat, label: 'Anthropic' },
                        ]}
                        value={apiFormat}
                        onChange={(nextFmt) => setApiFormat(nextFmt)}
                        layoutGroupId="models-format-pill"
                        ariaLabel="API wire format override"
                      />
                    </div>

                    {/* Optional Key Protection (sub-panel 16px - 12px p-3 = 10px inner option cards) */}
                    <div className="p-3.5 rounded-[16px] bg-[#FFF8F3] border border-[#F0DED2] space-y-3">
                      <div className="space-y-0.5">
                        <div className="text-[13px] font-semibold text-[#30251F]">
                          Key Protection (Optional)
                        </div>
                        <p className="text-[12px] text-[#6E584E]">
                          By default, your key stays ready on this device with no passphrase required. Or select Server Virtual Key (Topology 3) so your browser stores only an opaque connection ID.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setStorageMode('local_unencrypted')}
                          className={`min-h-[44px] p-3 rounded-[10px] border text-left transition-all cursor-pointer ${
                            storageMode === 'local_unencrypted'
                              ? 'bg-[#FFFFFF] border-[#DF6842] ring-1 ring-[#DF6842]'
                              : 'bg-[#FFFFFF] border-[#F0DED2] hover:bg-[#FFF0E5]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-semibold text-[12.5px] text-[#30251F]">
                            <HardDrive className="w-4 h-4 text-[#DF6842] shrink-0" />
                            <span>Remember on Device</span>
                          </div>
                          <p className="text-[11.5px] text-[#6E584E] mt-1">
                            Default · No passphrase needed.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setStorageMode('server_vault')}
                          className={`min-h-[44px] p-3 rounded-[10px] border text-left transition-all cursor-pointer ${
                            storageMode === 'server_vault'
                              ? 'bg-[#FFFFFF] border-[#DF6842] ring-1 ring-[#DF6842]'
                              : 'bg-[#FFFFFF] border-[#F0DED2] hover:bg-[#FFF0E5]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-semibold text-[12.5px] text-[#30251F]">
                            <ShieldCheck className="w-4 h-4 text-[#DF6842] shrink-0" />
                            <span>Server Virtual Key (Topology 3)</span>
                          </div>
                          <p className="text-[11.5px] text-[#6E584E] mt-1">
                            Write-only server envelope vault · Browser keeps only connectionId.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setStorageMode('encrypted_local')}
                          className={`min-h-[44px] p-3 rounded-[10px] border text-left transition-all cursor-pointer ${
                            storageMode === 'encrypted_local'
                              ? 'bg-[#FFFFFF] border-[#DF6842] ring-1 ring-[#DF6842]'
                              : 'bg-[#FFFFFF] border-[#F0DED2] hover:bg-[#FFF0E5]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-semibold text-[12.5px] text-[#30251F]">
                            <Lock className="w-4 h-4 text-[#DF6842] shrink-0" />
                            <span>Vault Passphrase</span>
                          </div>
                          <p className="text-[11.5px] text-[#6E584E] mt-1">
                            Client-side AES-256-GCM lock.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setStorageMode('memory_only')}
                          className={`min-h-[44px] p-3 rounded-[10px] border text-left transition-all cursor-pointer ${
                            storageMode === 'memory_only'
                              ? 'bg-[#FFFFFF] border-[#DF6842] ring-1 ring-[#DF6842]'
                              : 'bg-[#FFFFFF] border-[#F0DED2] hover:bg-[#FFF0E5]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 font-semibold text-[12.5px] text-[#30251F]">
                            <Activity className="w-4 h-4 text-[#DF6842] shrink-0" />
                            <span>Session-Only (RAM)</span>
                          </div>
                          <p className="text-[11.5px] text-[#6E584E] mt-1">
                            Cleared when tab closes.
                          </p>
                        </button>
                      </div>

                      <div
                        className="pebble-disclosure-grid"
                        data-open={storageMode === 'encrypted_local' ? 'true' : 'false'}
                      >
                        <div className="pebble-disclosure-inner">
                          <div className="pt-2 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor="vault-passphrase"
                                className="block text-[12.5px] font-medium text-[#30251F]"
                              >
                                Vault Passphrase ({MIN_PASSPHRASE_LENGTH}+ chars)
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
                              placeholder={`Enter passphrase (${MIN_PASSPHRASE_LENGTH}+ characters)...`}
                              className="w-full min-h-[44px] px-3.5 py-2 rounded-[10px] bg-[#FFFFFF] border border-[#EBD6C8] text-[14px] text-[#30251F] placeholder:text-[#7A6459] focus:outline-none focus:ring-2 focus:ring-[#DF6842] [-webkit-text-security:disc]"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Modality Capability Overrides (sub-panel 16px - 12px = 8px..10px inner controls) */}
                    <div className="p-3.5 rounded-[16px] bg-[#FFF8F3] border border-[#F0DED2] space-y-2">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <div>
                          <div className="text-[13px] font-semibold text-[#30251F]">
                            Modality Overrides (Optional)
                          </div>
                          <p className="text-[11px] text-[#7A6459]">
                            Enable extra studio workspaces for custom or specialized model IDs.
                          </p>
                        </div>
                        {presetModality && (
                          <span className="px-2.5 py-0.5 rounded-[8px] bg-[#FFF0E5] border border-[#DF6842]/40 font-mono text-[11px] font-semibold text-[#B8431A]">
                            Pre-configured for {presetModality.toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {(
                          [
                            { id: 'image', label: 'Image Generation' },
                            { id: 'video', label: 'Video Generation' },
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
                              className={`min-h-[42px] px-3 py-1.5 rounded-[10px] border text-[12px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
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
                        Effective modalities:{' '}
                        <span className="text-[#30251F] font-semibold">
                          {getModelModalities({
                            id: 'preview',
                            customName: customName || modelId || 'Preview',
                            provider: inferredProvider,
                            apiFormat,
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

                    {/* Custom HTTP Headers */}
                    <div className="space-y-1.5">
                      <label className="block text-[12px] font-medium text-[#7A6459]">
                        Custom HTTP Headers (JSON — e.g. HTTP-Referer, X-Title, Organization ID)
                      </label>
                      <textarea
                        rows={3}
                        value={customHeadersJson}
                        onChange={(e) => setCustomHeadersJson(e.target.value)}
                        spellCheck={false}
                        className="w-full p-3.5 rounded-[12px] bg-[#30251F] text-[#FFF4EC] font-mono text-[13px] border border-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
                      />
                    </div>

                    {/* Extra Request Body Parameters */}
                    <div className="space-y-1.5">
                      <label className="block text-[12px] font-medium text-[#7A6459]">
                        Extra Request Body Parameters (JSON — merged into request payload)
                      </label>
                      <textarea
                        rows={3}
                        value={optionalParamsJson}
                        onChange={(e) => setOptionalParamsJson(e.target.value)}
                        spellCheck={false}
                        className="w-full p-3.5 rounded-[12px] bg-[#30251F] text-[#FFF4EC] font-mono text-[13px] border border-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Test Connection Result Banner */}
            {testResult && (
              <div
                className={`p-3.5 rounded-[14px] space-y-2.5 text-[13px] font-medium ${
                  testResult.ok
                    ? 'bg-[#E6F4EC] text-[#2E6F4E]'
                    : 'bg-[#FBEAE5] text-[#A84436]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {testResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span className="font-mono text-[13px] break-words">
                    {testResult.message}
                  </span>
                </div>
                {testResult.diagnostics && (
                  <div className="pt-2 border-t border-current/15 space-y-1.5 font-mono text-[11px]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 opacity-90">
                      <span>{testResult.diagnostics.hostname}</span>
                      <span aria-hidden="true">·</span>
                      <span>{testResult.diagnostics.protocolLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {testResult.diagnostics.transport === 'server_relay'
                          ? 'Server Relay'
                          : testResult.diagnostics.transport ===
                            'browser_direct_lan'
                          ? 'LAN Direct'
                          : 'Local Direct'}
                      </span>
                      {testResult.diagnostics.errorLayer && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="uppercase font-semibold">
                            Layer: {testResult.diagnostics.errorLayer}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-0.5">
                      {testResult.diagnostics.stages
                        .filter((st) => st.status !== 'skipped')
                        .map((st) => (
                          <div
                            key={st.id}
                            className="flex items-center justify-between gap-2 px-2 py-1 rounded-[8px] bg-[#FFFFFF]/65 text-[#30251F]"
                            title={st.detail}
                          >
                            <span className="truncate">{st.label}</span>
                            <span
                              className={`uppercase font-semibold shrink-0 ${
                                st.status === 'pass'
                                  ? 'text-[#2E6F4E]'
                                  : st.status === 'warn'
                                  ? 'text-[#8A5218]'
                                  : 'text-[#A84436]'
                              }`}
                            >
                              {st.status === 'pass'
                                ? 'OK'
                                : st.status === 'warn'
                                ? 'WARN'
                                : 'FAIL'}
                              {typeof st.latencyMs === 'number'
                                ? ` ${st.latencyMs}ms`
                                : ''}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Form Validation Error */}
            {formError && (
              <div className="p-3.5 rounded-[12px] bg-[#FBEAE5] text-[#A84436] text-[13px] flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Action Buttons (concentric 12px inside 28px card) */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-[#EBD6C8]">
              <M3RippleButton
                tone="warm"
                onClick={resetForm}
                className="min-h-[44px] px-4 py-2.5 rounded-[12px] bg-[#FFF8F3] hover:bg-[#F3E6DE] text-[#6E584E] hover:text-[#30251F] text-[14px] font-semibold"
              >
                {editingProfileId ? 'Cancel' : 'Clear'}
              </M3RippleButton>

              <M3RippleButton
                tone="warm"
                onClick={handleTestConnection}
                disabled={isTesting}
                className="min-h-[44px] px-5 py-2.5 rounded-[12px] bg-[#FCECE1] hover:bg-[#FFE1D0] text-[#783D28] text-[14px] font-semibold disabled:opacity-60"
              >
                {isTesting ? 'Testing Endpoint...' : 'Test connection'}
              </M3RippleButton>

              <M3RippleButton
                type="submit"
                tone="dark"
                className="min-h-[44px] px-6 py-2.5 rounded-[12px] bg-[#F47F55] hover:bg-[#EA7348] text-[#30251F] text-[14px] font-bold inline-flex items-center gap-2 shadow-[0_3px_12px_rgba(244,127,85,0.26)]"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>{editingProfileId ? 'Update model' : 'Save model'}</span>
              </M3RippleButton>
            </div>
          </form>

          {/* Right Column: Saved Models (outer 28px - 16px p-4..p-5 = 14px model cards; inner controls 8px..10px) */}
          <div className="lg:col-span-5 space-y-5">
            <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 space-y-4 shadow-[0_6px_26px_rgba(48,37,31,0.03)]">
              <div className="flex items-center justify-between">
                <h2 className="font-heading font-extrabold text-[19px] text-[#30251F]">
                  Saved Models ({profiles.length})
                </h2>
                <span className="text-[12px] text-[#6E584E]">
                  All connected endpoints
                </span>
              </div>

              {profiles.length === 0 ? (
                <div className="p-8 rounded-[14px] bg-[#FFF8F3] border border-[#F0DED2] text-center space-y-2">
                  <p className="font-heading font-semibold text-[15px] text-[#30251F]">
                    No API connections yet
                  </p>
                  <p className="text-[13px] text-[#7A6459]">
                    Enter your endpoint URL, API key, and model ID on the left to connect any AI provider.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {profiles.map((profile, idx) => {
                    const isActive = profile.id === activeModelId;
                    const profileFormat = detectApiFormat(
                      profile.endpointUrl,
                      profile.apiFormat
                    );
                    const isLocal = isLocalhostEndpointUrl(profile.endpointUrl);
                    const isServerVault =
                      profile.storageMode === 'server_vault' &&
                      Boolean(profile.connectionId);
                    const isUnlocked =
                      profile.storageMode === 'local_unencrypted' ||
                      isServerVault ||
                      isLocal ||
                      Boolean(unlockedSecretsMap[profile.id]?.rawApiKey);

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
                        className={`pebble-card-lift p-3.5 rounded-[14px] bg-[#FFFFFF] border ${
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
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#FFE1D0] text-[#783D28]">
                                    Active
                                  </span>
                                )}
                              </div>

                              <div className="font-mono text-[12px] text-[#7A6459] truncate">
                                {profile.modelId} · {profile.maskedKey}
                              </div>

                              <div className="font-mono text-[11px] text-[#6E584E] flex flex-wrap items-center gap-x-1.5">
                                <span className="truncate max-w-full">
                                  {extractEndpointHostname(profile.endpointUrl)}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {getApiFormatDisplayLabel(profileFormat)}
                                </span>
                              </div>

                              {/* Status & Key Storage State */}
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                {profile.status === 'connected' && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[12px] font-medium bg-[#E6F4EC] text-[#2E6F4E]">
                                    <Check className="w-3 h-3" />
                                    <span>Connected</span>
                                  </span>
                                )}
                                {profile.status === 'error' && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[12px] font-medium bg-[#FBEAE5] text-[#A84436]">
                                    <span>Error</span>
                                  </span>
                                )}
                                {profile.status === 'untested' && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[12px] font-medium bg-[#F3E6DE] text-[#7A6459]">
                                    <span>Saved</span>
                                  </span>
                                )}

                                {profile.storageMode === 'server_vault' ? (
                                  <span
                                    className="inline-flex items-center gap-1 text-[12px] text-[#2E6F4E]"
                                    title={
                                      profile.connectionId
                                        ? `Virtual Key ID: ${profile.connectionId}`
                                        : 'Server Virtual Key Vault (Topology 3)'
                                    }
                                  >
                                    <ShieldCheck className="w-3 h-3" />
                                    <span>Server Virtual Key</span>
                                  </span>
                                ) : profile.storageMode === 'local_unencrypted' ? (
                                  <span className="inline-flex items-center gap-1 text-[12px] text-[#2E6F4E]">
                                    <HardDrive className="w-3 h-3" />
                                    <span>Ready on Device</span>
                                  </span>
                                ) : profile.storageMode === 'memory_only' ? (
                                  <span className="inline-flex items-center gap-1 text-[12px] text-[#783D28]">
                                    <Activity className="w-3 h-3" />
                                    <span>Session Only</span>
                                  </span>
                                ) : isUnlocked ? (
                                  <span className="inline-flex items-center gap-1 text-[12px] text-[#2E6F4E]">
                                    <Unlock className="w-3 h-3" />
                                    <span>Vault Unlocked</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setUnlockTargetProfile(profile);
                                      setUnlockPassphraseInput('');
                                      setUnlockError(null);
                                    }}
                                    className="min-h-[40px] px-2 rounded-[8px] inline-flex items-center gap-1 text-[12px] font-semibold text-[#B8431A] hover:text-[#783D28] underline cursor-pointer"
                                  >
                                    <Lock className="w-3 h-3" />
                                    <span>Locked · Click to Unlock</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Edit, Duplicate, Delete Actions (concentric 8px inside 14px card) */}
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleEditProfile(profile)}
                              className="min-w-[38px] min-h-[38px] w-9.5 h-9.5 rounded-[8px] flex items-center justify-center text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFF0E5] transition-colors cursor-pointer"
                              title="Edit Model"
                              aria-label={`Edit ${profile.customName}`}
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDuplicateProfile(profile)}
                              className="min-w-[38px] min-h-[38px] w-9.5 h-9.5 rounded-[8px] flex items-center justify-center text-[#7A6459] hover:text-[#30251F] hover:bg-[#FFF0E5] transition-colors cursor-pointer"
                              title="Duplicate Model"
                              aria-label={`Duplicate ${profile.customName}`}
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                            <M3RippleButton
                              type="button"
                              tone="warm"
                              morph="pill"
                              onClick={() => onDeleteProfile(profile.id)}
                              className="min-w-[38px] min-h-[38px] w-9.5 h-9.5 rounded-[8px] flex items-center justify-center text-[#A84436] hover:bg-[#FBEAE5] transition-colors cursor-pointer"
                              title="Delete Model"
                              ariaLabel={`Delete ${profile.customName}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </M3RippleButton>
                          </div>
                        </div>

                        {/* Test Connection & Use Active Row */}
                        <div className="mt-3 pt-2.5 border-t border-[#EBD6C8] flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <M3RippleButton
                              type="button"
                              tone="warm"
                              morph="pill"
                              onClick={() => handleTestSavedKey(profile)}
                              disabled={testingSavedId === profile.id}
                              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[8px] bg-[#FFF0E5] hover:bg-[#FFE1D0] text-[#783D28] text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                              title="Test live connection and latency"
                            >
                              {testingSavedId === profile.id ? (
                                <M3WavySpinner
                                  label="Testing connection"
                                  size="xs"
                                />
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
                                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[6px] text-[11px] font-mono font-medium ${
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
                                    {savedTestFeedback[profile.id]
                                      .modelsCount !== undefined && (
                                      <span>
                                        ·{' '}
                                        {
                                          savedTestFeedback[profile.id]
                                            .modelsCount
                                        }{' '}
                                        models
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
                              onClick={() => onSelectActiveModel(profile.id)}
                              className="min-h-[38px] px-2.5 rounded-[8px] text-[13px] font-semibold text-[#B8431A] hover:text-[#783D28] hover:bg-[#FFF0E5] cursor-pointer"
                            >
                              Use as Active Model →
                            </button>
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Storage & Workspace Data Controls (outer 28px - 16px = 12px stacked buttons) */}
            <div className="rounded-[28px] bg-[#FFFFFF] border border-[#EBD6C8] p-5 space-y-4 shadow-[0_6px_26px_rgba(48,37,31,0.03)]">
              <div className="space-y-1">
                <h2 className="font-heading font-extrabold text-[18px] text-[#30251F]">
                  Device Storage &amp; Optional Vault
                </h2>
                <p className="text-[13px] text-[#6E584E]">
                  Keys stay on your device. Passphrase-protected vault keys auto-lock after 15 minutes of inactivity.
                </p>
              </div>

              <div className="space-y-2.5 pt-1">
                {onLockVault && (
                  <M3RippleButton
                    tone="warm"
                    onClick={onLockVault}
                    disabled={protectedUnlockedCount === 0}
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-[12px] bg-[#FCECE1] hover:bg-[#FFE1D0] disabled:opacity-60 text-[#783D28] text-[13px] font-semibold flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <Lock className="w-4 h-4" />
                      <span>Lock Protected Vault Keys</span>
                    </span>
                    <span className="text-[12px] font-mono tabular-nums text-[#783D28]">
                      {protectedUnlockedCount} Unlocked
                    </span>
                  </M3RippleButton>
                )}

                {onOpenDataBackup && (
                  <M3RippleButton
                    tone="warm"
                    morph="pill"
                    onClick={onOpenDataBackup}
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-[12px] bg-[#FFF8F3] hover:bg-[#FCECE1] border border-[#EBD6C8] text-[#30251F] text-[13px] font-semibold flex items-center justify-between gap-2"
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
                    Optional AES-256-GCM · 600,000 PBKDF2 iterations
                  </span>
                  <button
                    type="button"
                    onClick={onOpenPrivacyGuarantee}
                    className="self-start min-h-[36px] inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#783D28] hover:text-[#30251F] hover:underline transition-colors cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#DF6842] shrink-0" />
                    <span>Privacy &amp; Key Handling Details</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Passphrase Unlock Modal for Encrypted Profiles (outer 28px - 16px = 12px inner) */}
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
              autoComplete="off"
              className="w-full max-w-md rounded-[28px] bg-[#FFF8F3] border border-[#EBD6C8] p-5 space-y-4 shadow-[0_24px_60px_rgba(48,37,31,0.22)]"
            >
              <div className="flex items-center gap-3">
                <M3ExpressiveShapeBadge isActive className="w-11 h-11 rounded-[12px] bg-[#FFE1D0]">
                  <Lock className="w-5 h-5 text-[#783D28]" />
                </M3ExpressiveShapeBadge>
                <div>
                  <h3 className="font-heading font-extrabold text-[18px] text-[#30251F]">
                    Unlock &ldquo;{unlockTargetProfile.customName}&rdquo;
                  </h3>
                  <p className="text-[13px] text-[#6E584E]">
                    Enter your Vault Passphrase to decrypt this saved key for the current session.
                  </p>
                </div>
              </div>

              <input
                type="text"
                name="pebble-unlock-passphrase"
                value={unlockPassphraseInput}
                onChange={(e) => setUnlockPassphraseInput(e.target.value)}
                placeholder="Enter Vault Passphrase (12+ chars)..."
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                data-form-type="other"
                autoFocus
                className="w-full min-h-[46px] px-4 py-2 rounded-[12px] bg-[#FFFFFF] border border-[#EBD6C8] text-[14px] text-[#30251F] focus:outline-none focus:ring-2 focus:ring-[#DF6842] [-webkit-text-security:disc]"
              />

              {unlockError && (
                <p className="text-[13px] text-[#A84436] bg-[#FBEAE5] px-3.5 py-2.5 rounded-[12px]">
                  {unlockError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <M3RippleButton
                  tone="warm"
                  onClick={() => setUnlockTargetProfile(null)}
                  className="min-h-[44px] px-4 py-2 rounded-[12px] text-[13px] font-semibold text-[#6E584E] hover:bg-[#FCECE1]"
                >
                  Cancel
                </M3RippleButton>
                <M3RippleButton
                  type="submit"
                  tone="dark"
                  className="min-h-[44px] px-5 py-2 rounded-[12px] bg-[#F47F55] hover:bg-[#EA7348] text-[#30251F] text-[14px] font-bold shadow-xs"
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
