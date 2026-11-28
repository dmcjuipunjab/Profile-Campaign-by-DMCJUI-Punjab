import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes,
} from 'firebase/storage';
import {
  ADMIN_EMAIL,
  auth,
  db,
  FIRESTORE_TIMEOUT_MS,
  googleProvider,
  handleFirestoreError,
  isFirebaseConfigured,
  isVerifiedAdminUser,
  OperationType,
  storage,
  withTimeout,
} from '../lib/firebase';
import {
  fetchSupporterCount,
  writeCachedConfig,
  writeCachedStats,
} from '../lib/campaignService';
import {
  formatBytes,
  optimizeGalleryJpeg,
  validateTransparentPngFrame,
  type OptimizedGalleryJpeg,
  type ValidatedPngFrame,
} from '../lib/imageOptimizer';
import {
  DEFAULT_CAMPAIGN_CONFIG,
  DEFAULT_FRAME_URL,
  DEFAULT_SLIDE_URLS,
  type CampaignConfig,
  type CampaignFrame,
  type GalleryImage,
} from '../types/campaign';

interface AdminConsoleProps {
  config: CampaignConfig;
  supportersCount: number;
  onConfigSaved: (next: CampaignConfig) => void;
  onSupportersChanged: (next: number) => void;
  onBackToStudio: () => void;
}

const GALLERY_PAGE_SIZE = 20;

function makeValidDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export default function AdminConsole({
  config,
  supportersCount,
  onConfigSaved,
  onSupportersChanged,
  onBackToStudio,
}: AdminConsoleProps) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);

  // KPI state
  const [isRefreshingStats, setIsRefreshingStats] = useState(false);
  const [confirmResetStats, setConfirmResetStats] = useState(false);
  const [isResettingStats, setIsResettingStats] = useState(false);

  // Branding & config editor state
  const [eyebrow, setEyebrow] = useState(config.eyebrow);
  const [headlineLine1, setHeadlineLine1] = useState(config.headlineLine1);
  const [headlineLine2, setHeadlineLine2] = useState(config.headlineLine2);
  const [meta, setMeta] = useState(config.meta || '');
  const [activeFrameUrl, setActiveFrameUrl] = useState(config.activeFrameUrl);
  const [slideUrls, setSlideUrls] = useState<string[]>(config.slideUrls);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [configFeedback, setConfigFeedback] = useState<string | null>(null);

  // Frame uploader & library state
  const [frames, setFrames] = useState<CampaignFrame[]>([]);
  const [isLoadingFrames, setIsLoadingFrames] = useState(false);
  const [pendingFrame, setPendingFrame] = useState<ValidatedPngFrame | null>(null);
  const [frameName, setFrameName] = useState('');
  const [frameError, setFrameError] = useState<string | null>(null);
  const [isUploadingFrame, setIsUploadingFrame] = useState(false);

  // Gallery optimizer & paginated library state
  const [pendingGallery, setPendingGallery] = useState<OptimizedGalleryJpeg | null>(null);
  const [galleryTitle, setGalleryTitle] = useState('');
  const [includeInSlider, setIncludeInSlider] = useState(true);
  const [galleryError, setGalleryError] = useState<string | null>(null);
  const [isOptimizingGallery, setIsOptimizingGallery] = useState(false);
  const [isUploadingGallery, setIsUploadingGallery] = useState(false);

  const [galleryItems, setGalleryItems] = useState<GalleryImage[]>([]);
  const [isLoadingGallery, setIsLoadingGallery] = useState(false);
  const [pageCursors, setPageCursors] = useState<
    Array<QueryDocumentSnapshot<DocumentData> | null>
  >([null]);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);

  // Keep form synced when config prop updates
  useEffect(() => {
    setEyebrow(config.eyebrow);
    setHeadlineLine1(config.headlineLine1);
    setHeadlineLine2(config.headlineLine2);
    setMeta(config.meta || '');
    setActiveFrameUrl(config.activeFrameUrl);
    setSlideUrls(config.slideUrls);
  }, [config]);

  useEffect(() => {
    const firebaseAuth = auth;
    if (!firebaseAuth) {
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(firebaseAuth, async (nextUser) => {
      if (nextUser && !isVerifiedAdminUser(nextUser)) {
        setAuthError(
          `Access restricted to verified administrator (${ADMIN_EMAIL}). Signed in account (${nextUser.email || 'unknown'}) is not authorized.`
        );
        await signOut(firebaseAuth);
        setUser(null);
      } else {
        setAuthError(null);
        setUser(nextUser);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const loadFrames = useCallback(async () => {
    if (!db || !isVerifiedAdminUser(user)) return;
    setIsLoadingFrames(true);
    try {
      const q = query(collection(db, 'campaign_frames'), orderBy('createdAt', 'desc'), limit(50));
      const snap = await withTimeout(getDocs(q), FIRESTORE_TIMEOUT_MS);
      const list: CampaignFrame[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name || 'Untitled Frame'),
          url: String(data.url || ''),
          storagePath: typeof data.storagePath === 'string' ? data.storagePath : undefined,
          width: Number(data.width || 0),
          height: Number(data.height || 0),
          sizeBytes: Number(data.sizeBytes || 0),
          createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
        };
      });
      setFrames(list);
    } catch (err) {
      console.error('Failed to load frames:', err);
      setFrameError('Failed to fetch campaign frames.');
    } finally {
      setIsLoadingFrames(false);
    }
  }, [user]);

  const loadGalleryPage = useCallback(
    async (
      cursor: QueryDocumentSnapshot<DocumentData> | null,
      targetPageIdx: number,
      cursorsStack: Array<QueryDocumentSnapshot<DocumentData> | null>
    ) => {
      if (!db || !isVerifiedAdminUser(user)) return;
      setIsLoadingGallery(true);
      setGalleryError(null);
      try {
        const constraints = cursor
          ? [
              orderBy('createdAt', 'desc'),
              startAfter(cursor),
              limit(GALLERY_PAGE_SIZE + 1),
            ]
          : [orderBy('createdAt', 'desc'), limit(GALLERY_PAGE_SIZE + 1)];

        const snap = await withTimeout(
          getDocs(query(collection(db, 'gallery_images'), ...constraints)),
          FIRESTORE_TIMEOUT_MS
        );

        const docs = snap.docs;
        const more = docs.length > GALLERY_PAGE_SIZE;
        const pageDocs = more ? docs.slice(0, GALLERY_PAGE_SIZE) : docs;

        const mapped: GalleryImage[] = pageDocs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title || 'Gathering Photo'),
            url: String(data.url || ''),
            storagePath: String(data.storagePath || ''),
            width: Number(data.width || 0),
            height: Number(data.height || 0),
            sizeBytes: Number(data.sizeBytes || 0),
            mimeType: 'image/jpeg',
            includedInSlider: Boolean(data.includedInSlider),
            createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
          };
        });

        setGalleryItems(mapped);
        setHasNextPage(more);
        setCurrentPageIndex(targetPageIdx);

        if (more && pageDocs.length > 0) {
          const nextCursor = pageDocs[pageDocs.length - 1];
          const updatedStack = [...cursorsStack];
          updatedStack[targetPageIdx + 1] = nextCursor;
          setPageCursors(updatedStack);
        }
      } catch (err) {
        console.error('Failed to load gallery page:', err);
        setGalleryError('Failed to fetch gallery images.');
      } finally {
        setIsLoadingGallery(false);
      }
    },
    [user]
  );

  useEffect(() => {
    if (isVerifiedAdminUser(user)) {
      void loadFrames();
      void loadGalleryPage(null, 0, [null]);
    }
  }, [user, loadFrames, loadGalleryPage]);

  // Cleanup preview object URLs on unmount/change
  useEffect(() => {
    return () => {
      if (pendingFrame) URL.revokeObjectURL(pendingFrame.previewUrl);
    };
  }, [pendingFrame]);

  useEffect(() => {
    return () => {
      if (pendingGallery) URL.revokeObjectURL(pendingGallery.previewUrl);
    };
  }, [pendingGallery]);

  const handleSignIn = async () => {
    if (!auth) {
      setAuthError('Firebase Auth is not configured in this environment.');
      return;
    }
    setAuthError(null);
    setIsSigningIn(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      if (!isVerifiedAdminUser(result.user)) {
        await signOut(auth);
        setAuthError(
          `Only verified administrator (${ADMIN_EMAIL}) is allowed to access the Admin Console.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In cancelled or failed.';
      setAuthError(msg);
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    if (!auth) return;
    await signOut(auth);
  };

  const handleRefreshStats = async () => {
    setIsRefreshingStats(true);
    try {
      const fresh = await fetchSupporterCount({ forceRefresh: true });
      onSupportersChanged(fresh);
    } finally {
      setIsRefreshingStats(false);
    }
  };

  const handleResetStats = async () => {
    if (!db || !isVerifiedAdminUser(user)) return;
    setIsResettingStats(true);
    try {
      await withTimeout(
        setDoc(doc(db, 'stats', 'supporters_v2'), {
          count: 0,
          updatedAt: serverTimestamp(),
        }),
        FIRESTORE_TIMEOUT_MS
      );
      writeCachedStats(0);
      onSupportersChanged(0);
      setConfirmResetStats(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'stats/supporters_v2');
    } finally {
      setIsResettingStats(false);
    }
  };

  const persistCampaignConfig = async (next: CampaignConfig) => {
    if (!db || !user || !isVerifiedAdminUser(user)) return;
    const payload = {
      eyebrow: next.eyebrow.trim().slice(0, 120) || DEFAULT_CAMPAIGN_CONFIG.eyebrow,
      headlineLine1:
        next.headlineLine1.trim().slice(0, 160) || DEFAULT_CAMPAIGN_CONFIG.headlineLine1,
      headlineLine2:
        next.headlineLine2.trim().slice(0, 160) || DEFAULT_CAMPAIGN_CONFIG.headlineLine2,
      meta: (next.meta || '').trim().slice(0, 240),
      activeFrameUrl:
        next.activeFrameUrl.trim().slice(0, 2048) || DEFAULT_FRAME_URL,
      slideUrls: next.slideUrls.slice(0, 50),
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    try {
      await withTimeout(
        setDoc(doc(db, 'campaign_config', 'active'), payload),
        FIRESTORE_TIMEOUT_MS
      );
      const savedConfig: CampaignConfig = {
        eyebrow: payload.eyebrow,
        headlineLine1: payload.headlineLine1,
        headlineLine2: payload.headlineLine2,
        meta: payload.meta,
        activeFrameUrl: payload.activeFrameUrl,
        slideUrls: payload.slideUrls.length > 0 ? payload.slideUrls : DEFAULT_SLIDE_URLS,
        updatedBy: user.uid,
      };
      writeCachedConfig(savedConfig);
      onConfigSaved(savedConfig);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'campaign_config/active');
    }
  };

  const handleSaveConfigForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingConfig(true);
    setConfigFeedback(null);
    try {
      await persistCampaignConfig({
        eyebrow,
        headlineLine1,
        headlineLine2,
        meta,
        activeFrameUrl,
        slideUrls,
      });
      setConfigFeedback('Campaign configuration saved and synced.');
    } catch (err) {
      setConfigFeedback(
        err instanceof Error ? err.message : 'Failed to save campaign configuration.'
      );
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleSelectFrameFile = async (file: File | undefined) => {
    if (!file) return;
    setFrameError(null);
    try {
      const validated = await validateTransparentPngFrame(file);
      setPendingFrame((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return validated;
      });
      setFrameName(file.name.replace(/\.png$/i, '').slice(0, 100) || 'Campaign Frame');
    } catch (err) {
      setFrameError(err instanceof Error ? err.message : 'Invalid PNG frame.');
    }
  };

  const handleUploadFrame = async () => {
    if (!pendingFrame || !db || !user || !isVerifiedAdminUser(user)) return;
    setIsUploadingFrame(true);
    setFrameError(null);

    try {
      const docId = makeValidDocId('frame');
      let uploadedUrl = '';
      let storagePath = '';

      if (storage) {
        try {
          storagePath = `frames/${docId}.png`;
          const storageRef = ref(storage, storagePath);
          await uploadBytes(storageRef, pendingFrame.file, {
            contentType: 'image/png',
            cacheControl: 'public, max-age=31536000',
          });
          uploadedUrl = await getDownloadURL(storageRef);
        } catch (storageErr) {
          console.warn('Firebase Storage frame upload failed, trying local dev route:', storageErr);
          storagePath = '';
        }
      }

      if (!uploadedUrl) {
        const idToken = await user.getIdToken();
        const dataBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Failed to read PNG file.'));
          reader.readAsDataURL(pendingFrame.file);
        });

        const resp = await fetch('/api/admin/frame', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            fileName: pendingFrame.file.name,
            dataBase64,
          }),
        });

        if (!resp.ok) {
          const body = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || 'Frame upload failed.');
        }
        const data = (await resp.json()) as { url: string };
        uploadedUrl = data.url;
      }

      await withTimeout(
        setDoc(doc(db, 'campaign_frames', docId), {
          name: (frameName.trim() || 'Campaign Frame').slice(0, 120),
          url: uploadedUrl,
          storagePath,
          width: Math.round(pendingFrame.width),
          height: Math.round(pendingFrame.height),
          sizeBytes: Math.round(pendingFrame.sizeBytes),
          createdAt: serverTimestamp(),
          createdBy: user.uid,
        }),
        FIRESTORE_TIMEOUT_MS
      );

      setPendingFrame(null);
      setFrameName('');
      await loadFrames();
    } catch (err) {
      setFrameError(err instanceof Error ? err.message : 'Frame upload failed.');
    } finally {
      setIsUploadingFrame(false);
    }
  };

  const handleActivateFrame = async (url: string) => {
    setActiveFrameUrl(url);
    await persistCampaignConfig({
      eyebrow,
      headlineLine1,
      headlineLine2,
      meta,
      activeFrameUrl: url,
      slideUrls,
    });
    setConfigFeedback('Active campaign frame updated.');
  };

  const handleDeleteFrame = async (frame: CampaignFrame) => {
    if (!db || !isVerifiedAdminUser(user)) return;
    try {
      if (storage && frame.storagePath) {
        await deleteObject(ref(storage, frame.storagePath)).catch(() => undefined);
      }
      await withTimeout(deleteDoc(doc(db, 'campaign_frames', frame.id)), FIRESTORE_TIMEOUT_MS);
      setFrames((prev) => prev.filter((f) => f.id !== frame.id));
    } catch (err) {
      setFrameError(err instanceof Error ? err.message : 'Failed to delete frame.');
    }
  };

  const handleSelectGalleryFile = async (file: File | undefined) => {
    if (!file) return;
    setGalleryError(null);
    setIsOptimizingGallery(true);
    try {
      const optimized = await optimizeGalleryJpeg(file);
      setPendingGallery((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return optimized;
      });
      setGalleryTitle(
        file.name.replace(/\.[^.]+$/, '').slice(0, 140) || 'Campaign Gathering'
      );
    } catch (err) {
      setGalleryError(err instanceof Error ? err.message : 'Image optimization failed.');
    } finally {
      setIsOptimizingGallery(false);
    }
  };

  const handleUploadGalleryImage = async () => {
    if (!pendingGallery || !db || !storage || !user || !isVerifiedAdminUser(user)) {
      if (!storage) {
        setGalleryError('Firebase Storage is required to upload gallery JPEG assets.');
      }
      return;
    }

    setIsUploadingGallery(true);
    setGalleryError(null);

    try {
      const docId = makeValidDocId('gallery');
      const storagePath = `gallery/${docId}.jpg`;
      const storageRef = ref(storage, storagePath);

      await uploadBytes(storageRef, pendingGallery.blob, {
        contentType: 'image/jpeg',
        cacheControl: 'public, max-age=31536000',
      });
      const url = await getDownloadURL(storageRef);

      await withTimeout(
        setDoc(doc(db, 'gallery_images', docId), {
          title: (galleryTitle.trim() || 'Campaign Gathering').slice(0, 160),
          url,
          storagePath,
          width: Math.round(pendingGallery.width),
          height: Math.round(pendingGallery.height),
          sizeBytes: Math.round(pendingGallery.sizeBytes),
          mimeType: 'image/jpeg',
          includedInSlider: includeInSlider,
          createdAt: serverTimestamp(),
          createdBy: user.uid,
        }),
        FIRESTORE_TIMEOUT_MS
      );

      if (includeInSlider) {
        const nextSlides = [url, ...slideUrls.filter((u) => u !== url && !DEFAULT_SLIDE_URLS.includes(u))].slice(0, 50);
        setSlideUrls(nextSlides);
        await persistCampaignConfig({
          eyebrow,
          headlineLine1,
          headlineLine2,
          meta,
          activeFrameUrl,
          slideUrls: nextSlides,
        });
      }

      setPendingGallery(null);
      setGalleryTitle('');
      await loadGalleryPage(null, 0, [null]);
    } catch (err) {
      setGalleryError(err instanceof Error ? err.message : 'Failed to upload gallery photo.');
    } finally {
      setIsUploadingGallery(false);
    }
  };

  const handleToggleGallerySlider = async (item: GalleryImage) => {
    if (!db || !isVerifiedAdminUser(user)) return;
    const nextIncluded = !item.includedInSlider;
    try {
      await withTimeout(
        updateDoc(doc(db, 'gallery_images', item.id), {
          includedInSlider: nextIncluded,
        }),
        FIRESTORE_TIMEOUT_MS
      );
      setGalleryItems((prev) =>
        prev.map((g) => (g.id === item.id ? { ...g, includedInSlider: nextIncluded } : g))
      );

      const customOnly = slideUrls.filter((u) => !DEFAULT_SLIDE_URLS.includes(u));
      const nextSlides = nextIncluded
        ? [item.url, ...customOnly.filter((u) => u !== item.url)].slice(0, 50)
        : customOnly.filter((u) => u !== item.url);
      const effectiveSlides = nextSlides.length > 0 ? nextSlides : DEFAULT_SLIDE_URLS;

      setSlideUrls(effectiveSlides);
      await persistCampaignConfig({
        eyebrow,
        headlineLine1,
        headlineLine2,
        meta,
        activeFrameUrl,
        slideUrls: effectiveSlides,
      });
    } catch (err) {
      setGalleryError(err instanceof Error ? err.message : 'Failed to update slider setting.');
    }
  };

  const handleDeleteGalleryItem = async (item: GalleryImage) => {
    if (!db || !isVerifiedAdminUser(user)) return;
    try {
      if (storage && item.storagePath) {
        await deleteObject(ref(storage, item.storagePath)).catch(() => undefined);
      }
      await withTimeout(
        deleteDoc(doc(db, 'gallery_images', item.id)),
        FIRESTORE_TIMEOUT_MS
      );

      const nextSlides = slideUrls.filter((u) => u !== item.url);
      const effectiveSlides = nextSlides.length > 0 ? nextSlides : DEFAULT_SLIDE_URLS;
      if (nextSlides.length !== slideUrls.length) {
        setSlideUrls(effectiveSlides);
        await persistCampaignConfig({
          eyebrow,
          headlineLine1,
          headlineLine2,
          meta,
          activeFrameUrl,
          slideUrls: effectiveSlides,
        });
      }

      await loadGalleryPage(pageCursors[currentPageIndex] ?? null, currentPageIndex, pageCursors);
    } catch (err) {
      setGalleryError(err instanceof Error ? err.message : 'Failed to delete gallery photo.');
    }
  };

  if (!authReady) {
    return (
      <section className="relative z-10 max-w-4xl mx-auto px-4 py-16 text-center">
        <p className="text-sm text-[#141D18]/70">Verifying administrator session...</p>
      </section>
    );
  }

  if (!user || !isVerifiedAdminUser(user)) {
    return (
      <section className="relative z-10 max-w-md mx-auto px-4 py-14">
        <div className="bg-white border border-[#E4E7E2] rounded-2xl p-6 sm:p-8 shadow-sm text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.15em] text-[#B08D57]">
            Admin Console
          </p>
          <h1 className="mt-2 font-display text-2xl font-bold text-[#141D18]">
            DMC JUI Punjab Administration
          </h1>
          <p className="mt-2 text-sm text-[#141D18]/70">
            Sign in with the verified campaign administrator Google account to manage frames, branding, and slideshow assets.
          </p>

          {!isFirebaseConfigured ? (
            <p className="mt-4 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
              Firebase credentials are not configured yet. Set VITE_FIREBASE_* environment variables or provide firebase-applet-config.json.
            </p>
          ) : null}

          {authError ? (
            <p role="alert" className="mt-4 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
              {authError}
            </p>
          ) : null}

          <button
            type="button"
            disabled={!isFirebaseConfigured || isSigningIn}
            onClick={handleSignIn}
            className="mt-6 w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-[#064E3B] hover:bg-[#053e2f] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>{isSigningIn ? 'Signing in...' : 'Sign in with Google'}</span>
          </button>

          <button
            type="button"
            onClick={onBackToStudio}
            className="mt-3 w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl border border-[#E4E7E2] text-sm font-medium text-[#141D18] hover:bg-[#FAF9F6] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to Profile Studio</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
      {/* Admin Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E7E2] pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.15em] text-[#B08D57]">
            Admin Console
          </p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#141D18]">
            Campaign Studio Control
          </h1>
          <p className="mt-1 text-xs text-[#141D18]/65">
            Signed in as {user.email}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBackToStudio}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E4E7E2] bg-white hover:bg-[#FAF9F6] text-xs sm:text-sm font-medium text-[#141D18] transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Profile Studio</span>
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E4E7E2] bg-white hover:bg-[#FAF9F6] text-xs sm:text-sm font-medium text-[#141D18] transition-colors whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border border-[#E4E7E2] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#B08D57]">
              Total Supporters
            </p>
            <p className="mt-1 font-mono tabular-nums text-3xl font-bold text-[#064E3B]">
              {supportersCount.toLocaleString()}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isRefreshingStats}
              onClick={handleRefreshStats}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E4E7E2] text-xs font-medium text-[#141D18] hover:bg-[#FAF9F6] transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingStats ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            {!confirmResetStats ? (
              <button
                type="button"
                onClick={() => setConfirmResetStats(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset to 0</span>
              </button>
            ) : (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isResettingStats}
                  onClick={handleResetStats}
                  className="px-3 py-2 rounded-xl bg-red-700 text-white text-xs font-semibold hover:bg-red-800 transition-colors"
                >
                  {isResettingStats ? 'Resetting...' : 'Confirm 0'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetStats(false)}
                  className="px-2.5 py-2 rounded-xl border border-[#E4E7E2] text-xs font-medium text-[#141D18] hover:bg-[#FAF9F6]"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="bg-white border border-[#E4E7E2] rounded-2xl p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#B08D57]">
              Available Campaign Frames
            </p>
            <p className="mt-1 font-mono tabular-nums text-3xl font-bold text-[#141D18]">
              {(frames.length + 1).toLocaleString()}
            </p>
            <p className="mt-0.5 text-xs text-[#141D18]/60">
              Includes 1 built-in default + {frames.length} uploaded frames
            </p>
          </div>
        </div>
      </div>

      {/* Campaign Branding & Active Frame Editor */}
      <form
        onSubmit={handleSaveConfigForm}
        className="bg-white border border-[#E4E7E2] rounded-2xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-[#141D18]">
            Campaign Branding &amp; Active Frame
          </h2>
          <button
            type="button"
            onClick={() => {
              setEyebrow(DEFAULT_CAMPAIGN_CONFIG.eyebrow);
              setHeadlineLine1(DEFAULT_CAMPAIGN_CONFIG.headlineLine1);
              setHeadlineLine2(DEFAULT_CAMPAIGN_CONFIG.headlineLine2);
              setMeta('');
              setActiveFrameUrl(DEFAULT_FRAME_URL);
            }}
            className="text-xs font-medium text-[#064E3B] hover:underline"
          >
            Restore Default Copy
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#141D18]/75 mb-1">
              Eyebrow
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={eyebrow}
              onChange={(e) => setEyebrow(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] text-sm focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#141D18]/75 mb-1">
              Optional Meta Note
            </label>
            <input
              type="text"
              maxLength={240}
              placeholder="Leave empty for clean headline"
              value={meta}
              onChange={(e) => setMeta(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] text-sm focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#141D18]/75 mb-1">
              Headline Line 1
            </label>
            <input
              type="text"
              required
              maxLength={160}
              value={headlineLine1}
              onChange={(e) => setHeadlineLine1(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] text-sm focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#141D18]/75 mb-1">
              Headline Line 2
            </label>
            <input
              type="text"
              required
              maxLength={160}
              value={headlineLine2}
              onChange={(e) => setHeadlineLine2(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] text-sm focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#141D18]/75 mb-1">
            Active Frame URL
          </label>
          <input
            type="text"
            required
            maxLength={2048}
            value={activeFrameUrl}
            onChange={(e) => setActiveFrameUrl(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#064E3B]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {configFeedback ? (
            <p className="text-xs font-medium text-[#064E3B]">{configFeedback}</p>
          ) : (
            <span />
          )}
          <button
            type="submit"
            disabled={isSavingConfig}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#064E3B] hover:bg-[#053e2f] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>{isSavingConfig ? 'Saving...' : 'Save Configuration'}</span>
          </button>
        </div>
      </form>

      {/* Transparent PNG Frame Uploader & Library */}
      <div className="bg-white border border-[#E4E7E2] rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#141D18]">
              Campaign PNG Frames
            </h2>
            <p className="text-xs text-[#141D18]/65">
              Requires RGBA transparent cutout PNG (200px–8000px, max 15 MB).
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] hover:bg-[#E4E7E2]/40 text-xs sm:text-sm font-medium text-[#141D18] cursor-pointer transition-colors">
            <Upload className="w-4 h-4 text-[#064E3B]" />
            <span>Select PNG Frame</span>
            <input
              type="file"
              accept="image/png"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                void handleSelectFrameFile(f);
              }}
            />
          </label>
        </div>

        {frameError ? (
          <p role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
            {frameError}
          </p>
        ) : null}

        {pendingFrame ? (
          <div className="p-4 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] flex flex-col sm:flex-row items-center gap-4">
            <img
              src={pendingFrame.previewUrl}
              alt="Pending PNG frame preview"
              className="w-24 h-24 rounded-lg object-contain bg-white border border-[#E4E7E2]"
            />
            <div className="flex-1 w-full space-y-2">
              <input
                type="text"
                maxLength={120}
                value={frameName}
                onChange={(e) => setFrameName(e.target.value)}
                placeholder="Frame label"
                className="w-full px-3 py-2 rounded-lg border border-[#E4E7E2] bg-white text-sm"
              />
              <p className="text-xs text-[#141D18]/70 font-mono">
                {pendingFrame.width}×{pendingFrame.height}px · {formatBytes(pendingFrame.sizeBytes)} · RGBA Verified
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPendingFrame(null)}
                className="px-3 py-2 rounded-xl border border-[#E4E7E2] bg-white text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUploadingFrame}
                onClick={handleUploadFrame}
                className="px-4 py-2 rounded-xl bg-[#064E3B] text-white text-xs font-semibold hover:bg-[#053e2f] disabled:opacity-50"
              >
                {isUploadingFrame ? 'Uploading...' : 'Upload Frame'}
              </button>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Built-in default frame card */}
          <div className="border border-[#E4E7E2] rounded-xl p-3.5 flex flex-col gap-3 bg-[#FAF9F6]/60">
            <img
              src={DEFAULT_FRAME_URL}
              alt="Default campaign frame"
              loading="lazy"
              decoding="async"
              className="w-full aspect-square object-contain rounded-lg bg-white border border-[#E4E7E2]"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#141D18] truncate">
                  Official Default Frame
                </p>
                <p className="text-xs text-[#141D18]/60 font-mono">Built-in 4000×4000</p>
              </div>
              <button
                type="button"
                onClick={() => handleActivateFrame(DEFAULT_FRAME_URL)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  activeFrameUrl === DEFAULT_FRAME_URL
                    ? 'bg-[#064E3B] text-white'
                    : 'border border-[#E4E7E2] bg-white text-[#141D18] hover:bg-[#FAF9F6]'
                }`}
              >
                {activeFrameUrl === DEFAULT_FRAME_URL ? 'Active' : 'Set Active'}
              </button>
            </div>
          </div>

          {isLoadingFrames ? (
            <p className="text-xs text-[#141D18]/60 py-6">Loading frame library...</p>
          ) : (
            frames.map((frame) => {
              const isActive = activeFrameUrl === frame.url;
              return (
                <div
                  key={frame.id}
                  className="border border-[#E4E7E2] rounded-xl p-3.5 flex flex-col gap-3 bg-white"
                >
                  <img
                    src={frame.url}
                    alt={frame.name}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full aspect-square object-contain rounded-lg bg-[#FAF9F6] border border-[#E4E7E2]"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#141D18] truncate">
                      {frame.name}
                    </p>
                    <p className="text-xs text-[#141D18]/60 font-mono">
                      {frame.width}×{frame.height}px · {formatBytes(frame.sizeBytes)}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => handleActivateFrame(frame.url)}
                      className={`flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                        isActive
                          ? 'bg-[#064E3B] text-white'
                          : 'border border-[#E4E7E2] bg-[#FAF9F6] text-[#141D18] hover:bg-[#E4E7E2]/50'
                      }`}
                    >
                      {isActive ? <Check className="w-3.5 h-3.5" /> : null}
                      <span>{isActive ? 'Active' : 'Set Active'}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${frame.name}`}
                      onClick={() => handleDeleteFrame(frame)}
                      className="p-2 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Smart Adaptive Background / Slideshow JPEG Optimizer & Library */}
      <div className="bg-white border border-[#E4E7E2] rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#141D18]">
              Background Gathering Slideshow Optimizer
            </h2>
            <p className="text-xs text-[#141D18]/65">
              Converts strictly to JPEG, caps dimensions at 1920px, and compresses adaptively under 1 MB (target 300 KB–900 KB).
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] hover:bg-[#E4E7E2]/40 text-xs sm:text-sm font-medium text-[#141D18] cursor-pointer transition-colors">
            <ImagePlus className="w-4 h-4 text-[#064E3B]" />
            <span>{isOptimizingGallery ? 'Optimizing...' : 'Optimize & Add Photo'}</span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                void handleSelectGalleryFile(f);
              }}
            />
          </label>
        </div>

        {galleryError ? (
          <p role="alert" className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
            {galleryError}
          </p>
        ) : null}

        {pendingGallery ? (
          <div className="p-4 rounded-xl border border-[#E4E7E2] bg-[#FAF9F6] flex flex-col md:flex-row items-center gap-4">
            <img
              src={pendingGallery.previewUrl}
              alt="Optimized JPEG preview"
              className="w-36 h-24 rounded-lg object-cover border border-[#E4E7E2]"
            />
            <div className="flex-1 w-full space-y-2">
              <input
                type="text"
                maxLength={160}
                value={galleryTitle}
                onChange={(e) => setGalleryTitle(e.target.value)}
                placeholder="Gathering photo title"
                className="w-full px-3 py-2 rounded-lg border border-[#E4E7E2] bg-white text-sm"
              />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-[#141D18]/80">
                <span>Format: JPEG</span>
                <span>
                  {pendingGallery.width}×{pendingGallery.height}px
                </span>
                <span>
                  Original: {formatBytes(pendingGallery.originalSizeBytes)} → Compressed:{' '}
                  <strong className="text-[#064E3B]">
                    {formatBytes(pendingGallery.sizeBytes)}
                  </strong>
                </span>
                <span>Quality: {pendingGallery.qualityUsed}%</span>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-[#141D18]">
                <input
                  type="checkbox"
                  checked={includeInSlider}
                  onChange={(e) => setIncludeInSlider(e.target.checked)}
                  className="rounded border-[#E4E7E2] text-[#064E3B] focus:ring-[#064E3B]"
                />
                <span>Include in active background slideshow</span>
              </label>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPendingGallery(null)}
                className="px-3 py-2 rounded-xl border border-[#E4E7E2] bg-white text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUploadingGallery}
                onClick={handleUploadGalleryImage}
                className="px-4 py-2 rounded-xl bg-[#064E3B] text-white text-xs font-semibold hover:bg-[#053e2f] disabled:opacity-50"
              >
                {isUploadingGallery ? 'Uploading...' : 'Upload JPEG'}
              </button>
            </div>
          </div>
        ) : null}

        {isLoadingGallery ? (
          <p className="text-xs text-[#141D18]/60 py-6">Loading gathering photos...</p>
        ) : galleryItems.length === 0 ? (
          <p className="text-xs text-[#141D18]/60 py-4">
            No custom gathering JPEGs uploaded yet. Default local rally assets remain active.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {galleryItems.map((item) => (
              <div
                key={item.id}
                className="border border-[#E4E7E2] rounded-xl p-3 flex flex-col gap-2.5 bg-white"
              >
                <img
                  src={item.url}
                  alt={item.title}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full aspect-video object-cover rounded-lg border border-[#E4E7E2]"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#141D18] truncate">
                    {item.title}
                  </p>
                  <p className="text-[11px] font-mono text-[#141D18]/60">
                    {item.width}×{item.height} · {formatBytes(item.sizeBytes)}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleToggleGallerySlider(item)}
                    className={`flex-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold ${
                      item.includedInSlider
                        ? 'bg-[#064E3B] text-white'
                        : 'border border-[#E4E7E2] bg-[#FAF9F6] text-[#141D18]'
                    }`}
                  >
                    {item.includedInSlider ? 'In Slideshow' : 'Add to Slideshow'}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${item.title}`}
                    onClick={() => handleDeleteGalleryItem(item)}
                    className="p-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Cursor-based Pagination (20 per page) */}
        {(currentPageIndex > 0 || hasNextPage) && (
          <div className="flex items-center justify-between pt-2 border-t border-[#E4E7E2]">
            <button
              type="button"
              disabled={currentPageIndex === 0 || isLoadingGallery}
              onClick={() => {
                const prevIdx = Math.max(0, currentPageIndex - 1);
                void loadGalleryPage(pageCursors[prevIdx] ?? null, prevIdx, pageCursors);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E4E7E2] text-xs font-medium disabled:opacity-45"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous 20</span>
            </button>
            <span className="text-xs font-mono text-[#141D18]/65">
              Page {currentPageIndex + 1}
            </span>
            <button
              type="button"
              disabled={!hasNextPage || isLoadingGallery}
              onClick={() => {
                const nextIdx = currentPageIndex + 1;
                void loadGalleryPage(pageCursors[nextIdx] ?? null, nextIdx, pageCursors);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E4E7E2] text-xs font-medium disabled:opacity-45"
            >
              <span>Next 20</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
