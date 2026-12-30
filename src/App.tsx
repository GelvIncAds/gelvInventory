import React, { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { Navbar } from "./components/Navbar";
import { CatalogView } from "./components/CatalogView";
import { ItemDetailModal } from "./components/ItemDetailModal";
import { CampaignCalculator } from "./components/CampaignCalculator";
import { UserReservations } from "./components/UserReservations";
import { BranchRequestPortal } from "./components/BranchRequestPortal";
import { PrintQueueView } from "./components/PrintQueueView";
import { GoogleAuthModal } from "./components/GoogleAuthModal";
import { AdminPasscodeModal } from "./components/AdminPasscodeModal";
import { UserProfileView } from "./components/UserProfileView";
import { SiteSettingsView } from "./components/SiteSettingsView";
import { NotebookLMView } from "./components/NotebookLMView";
import { SearchLandingPage } from "./components/SearchLandingPage";
import { LoginPage } from "./components/LoginPage";
import { FloatingTeamChat } from "./components/FloatingTeamChat";
import { hasAdminDbAccess } from "./utils/roleAccess";
import { buildAdminSubStrainHeaders } from "./admin/adminApiClient";
import { isAdminSubStrainPath, getAdminTabFromPath, withBasePath, AdminSubStrainTab } from "./admin/adminRoutes";
import { AdItem } from "./types";
import { INITIAL_INVENTORY } from "./data/initialInventory";
import {
  clearInventoryCaches,
  fetchInventoryCatalog,
  filterInventoryList,
  prependOrReplaceInventoryItem,
  subscribeToInventoryLive,
  updateItemStockWithFallback,
  addItemWithFallback,
  deleteItemWithFallback,
} from "./utils/inventoryStore";
import { checkForUpdatedBuild } from "./utils/liveSync";
import { CheckCircle2, X } from "lucide-react";

const AdminSubStrainRoot = React.lazy(() => import("./admin/AdminSubStrainRoot"));

function MainApp() {
  const { user, isAdmin, authSuccessMessage, setAuthSuccessMessage, redirectToProfileTrigger } = useAuth();
  
  const [activeTab, setActiveTab] = useState<"landing" | "catalog" | "requests" | "print-queue" | "notebook" | "admin" | "profile" | "settings">(() => {
    if (typeof window !== "undefined" && isAdminSubStrainPath(window.location.pathname)) {
      return "admin";
    }
    return "landing";
  });
  const [initialAdminSubTab] = useState<AdminSubStrainTab>(() => {
    if (typeof window !== "undefined" && isAdminSubStrainPath(window.location.pathname)) {
      return getAdminTabFromPath(window.location.pathname);
    }
    return "employees";
  });
  const prevUserRef = useRef(user);
  const [items, setItems] = useState<AdItem[]>(() => INITIAL_INVENTORY);
  const [allItems, setAllItems] = useState<AdItem[]>(() => INITIAL_INVENTORY);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  // Search and Filter state
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [selectedCity, setSelectedCity] = useState<string>("All");
  const [inStockOnly, setInStockOnly] = useState<boolean>(false);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);

  // Detail Modal
  const [selectedItemModal, setSelectedItemModal] = useState<AdItem | null>(null);
  const [isSubmittingInquiry, setIsSubmittingInquiry] = useState<boolean>(false);
  const [landingResetKey, setLandingResetKey] = useState<number>(0);

  // Auto-dismiss auth success message
  useEffect(() => {
    if (authSuccessMessage) {
      const t = setTimeout(() => {
        setAuthSuccessMessage(null);
      }, 4500);
      return () => clearTimeout(t);
    }
  }, [authSuccessMessage, setAuthSuccessMessage]);

  // Fetch Inventory from Express API (with Firestore & localStorage static fallback)
  const fetchInventory = useCallback(async (showLoadingSpinner = false) => {
    if (showLoadingSpinner) setIsLoading(true);
    setIsSyncing(true);

    try {
      const hasActiveFilters = Boolean(
        searchQuery.trim() ||
          (selectedCategory && selectedCategory !== "All") ||
          (selectedCity && selectedCity !== "All") ||
          inStockOnly
      );

      const [nextItems, unfilteredItems] = await Promise.all([
        fetchInventoryCatalog({
          search: searchQuery,
          category: selectedCategory,
          location: selectedCity,
          inStockOnly,
        }),
        hasActiveFilters
          ? fetchInventoryCatalog({})
          : Promise.resolve(null),
      ]);
      const fullCatalog = unfilteredItems ?? nextItems;
      setItems(nextItems);
      setAllItems(fullCatalog);

      // Keep modal up to date if open
      setSelectedItemModal((prev) => {
        if (!prev) return null;
        const updatedSelected = fullCatalog.find((i: AdItem) => i.id === prev.id);
        return updatedSelected || prev;
      });
    } finally {
      setIsLoading(false);
      setIsSyncing(false);
    }
  }, [searchQuery, selectedCategory, selectedCity, inStockOnly]);

  const filtersRef = useRef({
    search: searchQuery,
    category: selectedCategory,
    location: selectedCity,
    inStockOnly,
  });
  filtersRef.current = {
    search: searchQuery,
    category: selectedCategory,
    location: selectedCity,
    inStockOnly,
  };

  const allItemsRef = useRef<AdItem[]>(allItems);
  allItemsRef.current = allItems;

  const fetchInventoryRef = useRef(fetchInventory);
  fetchInventoryRef.current = fetchInventory;

  // Trigger fetch on filter change (only when authenticated)
  useEffect(() => {
    if (!user) return;
    fetchInventory(true);
  }, [fetchInventory, user]);

  // Live build-version check on every reload, focus, visibility return, and reconnect
  useEffect(() => {
    void checkForUpdatedBuild();

    const handleLiveResync = () => {
      void checkForUpdatedBuild();
      if (user) {
        void fetchInventoryRef.current(false);
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        handleLiveResync();
      }
    };

    window.addEventListener("focus", handleLiveResync);
    window.addEventListener("online", handleLiveResync);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("focus", handleLiveResync);
      window.removeEventListener("online", handleLiveResync);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [user]);

  // Real-time inventory live subscription (only active when signed in)
  useEffect(() => {
    if (!user) return;
    const unsubscribe = subscribeToInventoryLive({
      enableRemoteSync: autoRefresh,
      onUpdate: (liveAllItems) => {
        setAllItems(liveAllItems);
        const filtered = filterInventoryList(liveAllItems, filtersRef.current);
        setItems(filtered);
        setSelectedItemModal((prev) => {
          if (!prev) return null;
          const updatedSelected = liveAllItems.find((i: AdItem) => i.id === prev.id);
          return updatedSelected || prev;
        });
      },
      onError: (err) => {
        console.warn("Live inventory sync warning:", err);
      },
    });
    return () => unsubscribe();
  }, [autoRefresh, user]);

  const canUseAdminDb = Boolean(isAdmin && (!user || hasAdminDbAccess(user.role, user.temporaryAdminClearance)));

  // Redirect non-admin or ineligible-role users if trying to access admin-only tabs directly
  useEffect(() => {
    if (!canUseAdminDb && (activeTab === "admin" || activeTab === "notebook")) {
      setActiveTab("catalog");
      if (typeof window !== "undefined" && isAdminSubStrainPath(window.location.pathname)) {
        window.history.replaceState({}, "", withBasePath("/"));
      }
    }
  }, [canUseAdminDb, activeTab]);

  // Keep browser URL synchronized when leaving Admin Sub-Strain for main user tabs
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (activeTab !== "admin" && isAdminSubStrainPath(window.location.pathname)) {
      window.history.pushState({}, "", withBasePath("/"));
    }
  }, [activeTab]);

  // Handle browser back/forward between main app and /admin/* sub-strain
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = () => {
      if (isAdminSubStrainPath(window.location.pathname)) {
        if (canUseAdminDb) {
          setActiveTab("admin");
        } else {
          window.history.replaceState({}, "", withBasePath("/"));
          setActiveTab("catalog");
        }
      } else if (activeTab === "admin") {
        setActiveTab("catalog");
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [canUseAdminDb, activeTab]);

  // Land on the landing page after signing in; reset private view state on sign out
  useEffect(() => {
    if (!prevUserRef.current && user) {
      const openedAdminUrl =
        typeof window !== "undefined" && isAdminSubStrainPath(window.location.pathname);
      if (openedAdminUrl && canUseAdminDb) {
        setActiveTab("admin");
      } else {
        setActiveTab("landing");
      }
    } else if (prevUserRef.current && !user) {
      setSelectedItemModal(null);
      setSearchQuery("");
      setActiveTab("landing");
    }
    prevUserRef.current = user;
  }, [user, canUseAdminDb]);

  useEffect(() => {
    if (redirectToProfileTrigger > 0 && user) {
      setActiveTab("profile");
    }
  }, [redirectToProfileTrigger, user]);

  // Admin Manual Stock & Threshold Change
  const handleUpdateStock = async (
    itemId: string,
    newStock: number,
    reason?: string,
    thresholds?: { lowStockThreshold?: number; criticalStockThreshold?: number }
  ) => {
    try {
      await updateItemStockWithFallback(
        itemId,
        {
          newStock,
          lowStockThreshold: thresholds?.lowStockThreshold,
          criticalStockThreshold: thresholds?.criticalStockThreshold,
          updatedBy: isAdmin ? "Admin Portal" : user ? user.name : "System User",
          reason: reason || "Manual Stock Adjustment via Database Console",
        },
        buildAdminSubStrainHeaders(user, isAdmin)
      );
      await fetchInventory(false);
    } catch (err: any) {
      alert("Error updating stock: " + err.message);
    }
  };

  // Admin Add New Asset
  const handleAddItem = async (newItemData: Partial<AdItem>) => {
    const createdItem = await addItemWithFallback(newItemData, buildAdminSubStrainHeaders(user, isAdmin));
    const nextAll = prependOrReplaceInventoryItem(allItemsRef.current, createdItem);
    allItemsRef.current = nextAll;
    setAllItems(nextAll);
    setItems(filterInventoryList(nextAll, filtersRef.current));
    await fetchInventory(false);
  };

  // Admin Delete Asset
  const handleDeleteItem = async (itemId: string) => {
    await deleteItemWithFallback(itemId, buildAdminSubStrainHeaders(user, isAdmin));
    await fetchInventory(false);
  };

  // Admin Reset Database
  const handleResetDatabase = async () => {
    const res = await fetch("/api/admin/reset", {
      method: "POST",
      headers: buildAdminSubStrainHeaders(user, isAdmin),
    });
    const json = await res.json();
    if (!json.success) {
      throw new Error(json.error || "Failed to reset database");
    }
    clearInventoryCaches();
    await fetchInventory(true);
  };

  // Submit Inquiry (User Hold Slot via Google Account)
  const handleSubmitInquiry = async (data: {
    itemId: string;
    userEmail: string;
    userName: string;
    durationDays: number;
    requestedUnits: number;
    startDate: string;
  }) => {
    setIsSubmittingInquiry(true);
    try {
      const res = await fetch("/api/inquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error || "Failed to submit booking reservation");
      }
      await fetchInventory(false);
      setSelectedItemModal(null);
    } catch (err: any) {
      alert("Error submitting reservation: " + err.message);
    } finally {
      setIsSubmittingInquiry(false);
    }
  };

  const handleOpenCatalogFromLanding = (initialQuery?: string) => {
    if (typeof initialQuery === "string") {
      setSearchQuery(initialQuery);
    }
    setActiveTab("catalog");
  };

  const handleGoLanding = () => {
    setSelectedItemModal(null);
    setSearchQuery("");
    setLandingResetKey((prev) => prev + 1);
    setActiveTab("landing");
    if (typeof window !== "undefined" && isAdminSubStrainPath(window.location.pathname)) {
      window.history.pushState({}, "", withBasePath("/"));
    }
  };

  const totalAvailableStock = (activeTab === "landing" ? allItems : items).reduce(
    (acc, curr) => acc + (curr.stock || 0),
    0
  );

  if (!user) {
    return <LoginPage />;
  }

  if (activeTab === "landing") {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-sky-600 selection:text-white">
        {authSuccessMessage && (
          <div className="fixed top-14 right-4 z-50 max-w-md bg-slate-900 text-emerald-300 px-3.5 py-2.5 rounded-sm border border-emerald-500/50 flex items-center justify-between gap-3 animate-in slide-in-from-top-4 duration-200">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-400" />
              <span className="text-xs font-medium">{authSuccessMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setAuthSuccessMessage(null)}
              className="text-slate-400 hover:text-white p-0.5 rounded-sm cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <Navbar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          totalAvailableStock={totalAvailableStock}
          isSyncing={isSyncing}
          onGoHome={handleGoLanding}
        />

        <main className="flex-1 flex flex-col">
          <SearchLandingPage
            key={landingResetKey}
            items={allItems}
            onSelectItem={(item) => setSelectedItemModal(item)}
            onOpenCatalog={handleOpenCatalogFromLanding}
          />
        </main>

        <ItemDetailModal
          item={selectedItemModal}
          onClose={() => setSelectedItemModal(null)}
          onSubmitInquiry={handleSubmitInquiry}
          isSubmitting={isSubmittingInquiry}
        />

        <GoogleAuthModal />
        <AdminPasscodeModal />
        <FloatingTeamChat />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-sky-600 selection:text-white">
      {/* Top Notification Toast */}
      {authSuccessMessage && (
        <div className="fixed top-14 right-4 z-50 max-w-md bg-slate-900 text-emerald-300 px-3.5 py-2.5 rounded-sm border border-emerald-500/50 flex items-center justify-between gap-3 animate-in slide-in-from-top-4 duration-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-400" />
            <span className="text-xs font-medium">{authSuccessMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setAuthSuccessMessage(null)}
            className="text-slate-400 hover:text-white p-0.5 rounded-sm cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Header / Navigation */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        totalAvailableStock={totalAvailableStock}
        isSyncing={isSyncing}
        onGoHome={handleGoLanding}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-5">
        {activeTab === "catalog" && (
          <CatalogView
            items={items}
            isLoading={isLoading}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            selectedCategory={selectedCategory}
            setSelectedCategory={setSelectedCategory}
            selectedCity={selectedCity}
            setSelectedCity={setSelectedCity}
            inStockOnly={inStockOnly}
            setInStockOnly={setInStockOnly}
            onSelectItem={(item) => setSelectedItemModal(item)}
            onQuickStockChange={handleUpdateStock}
            onRefresh={() => fetchInventory(true)}
            autoRefresh={autoRefresh}
            setAutoRefresh={setAutoRefresh}
          />
        )}

        {activeTab === "requests" && (
          <BranchRequestPortal
            items={allItems}
            user={user}
            onRefreshInventory={() => fetchInventory(true)}
          />
        )}

        {activeTab === "print-queue" && (
          <PrintQueueView items={allItems} user={user} />
        )}

        {activeTab === "notebook" && canUseAdminDb && (
          <NotebookLMView items={allItems} user={user} />
        )}

        {activeTab === "admin" && canUseAdminDb && (
          <Suspense
            fallback={
              <div className="p-8 text-center bg-slate-900 border border-slate-800 rounded-sm text-amber-300 text-xs font-semibold uppercase tracking-wider">
                Loading Admin workspace...
              </div>
            }
          >
            <AdminSubStrainRoot
              items={allItems}
              onUpdateStock={handleUpdateStock}
              onAddItem={handleAddItem}
              onDeleteItem={handleDeleteItem}
              onResetDatabase={handleResetDatabase}
              onRefresh={() => fetchInventory(true)}
              onExitSubStrain={() => setActiveTab("catalog")}
              initialSubTab={initialAdminSubTab}
            />
          </Suspense>
        )}

        {activeTab === "profile" && (
          <UserProfileView onNavigate={setActiveTab} />
        )}

        {activeTab === "settings" && (
          <SiteSettingsView
            onNavigate={setActiveTab}
            autoRefresh={autoRefresh}
            setAutoRefresh={setAutoRefresh}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="bg-slate-900/90 text-slate-400 border-t border-slate-800 py-3.5 text-[11px]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="tracking-wide">
            <span className="font-semibold uppercase tracking-[0.06em] text-slate-200">GELV INC</span>{" "}
            <span className="text-sky-400 uppercase tracking-[0.05em]">Advertising</span>{" "}
            <span className="text-slate-600 mx-1.5">&middot;</span>
            <span>Tarpaulin, Panaflex &amp; Signage Supply Chain</span>
          </div>
          <div className="flex items-center gap-3 uppercase tracking-wider text-[10px] text-slate-500">
            <span>HQ &amp; Branch Network</span>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <ItemDetailModal
        item={selectedItemModal}
        onClose={() => setSelectedItemModal(null)}
        onSubmitInquiry={handleSubmitInquiry}
        isSubmitting={isSubmittingInquiry}
      />

      <GoogleAuthModal />
      <AdminPasscodeModal />
      <FloatingTeamChat />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
