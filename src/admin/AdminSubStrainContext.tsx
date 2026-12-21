import React, { createContext, useContext, useState, useEffect, useMemo } from "react";
import { useAuth } from "../context/AuthContext";
import { getRoleAccessMeta, hasAdminDbAccess, hasActiveTemporaryClearance } from "../utils/roleAccess";
import { fetchAdminSubStrainStatus } from "./adminApiClient";
import {
  AdminSubStrainTab,
  getAdminTabFromPath,
  getAdminPathForTab,
  isAdminSubStrainPath,
  withBasePath,
} from "./adminRoutes";

export interface AdminSubStrainPermissions {
  viewAllRequisitions: boolean;
  manageEmployees: boolean;
  manageInventory: boolean;
  resetDatabase: boolean;
  recoverAccounts: boolean;
}

interface AdminSubStrainContextValue {
  subStrainActive: boolean;
  isAuthorized: boolean;
  serverVerified: boolean;
  clearanceRank: number;
  tierLabel: string;
  badgeText: string;
  activeSubTab: AdminSubStrainTab;
  activePath: string;
  permissions: AdminSubStrainPermissions;
  navigateSubTab: (tab: AdminSubStrainTab) => void;
}

const AdminSubStrainContext = createContext<AdminSubStrainContextValue | undefined>(undefined);

export const AdminSubStrainProvider: React.FC<{
  children: React.ReactNode;
  initialTab?: AdminSubStrainTab;
}> = ({ children, initialTab }) => {
  const { user, isAdmin } = useAuth();

  const [activeSubTab, setActiveSubTab] = useState<AdminSubStrainTab>(() => {
    if (initialTab) return initialTab;
    if (typeof window !== "undefined" && isAdminSubStrainPath(window.location.pathname)) {
      return getAdminTabFromPath(window.location.pathname);
    }
    return "employees";
  });

  const [serverVerified, setServerVerified] = useState<boolean>(false);

  const isRoleEligible = !user || hasAdminDbAccess(user.role, user.temporaryAdminClearance);
  const isAuthorized = Boolean(isAdmin && isRoleEligible);

  const roleMeta = useMemo(() => {
    if (user?.role || user?.temporaryAdminClearance) {
      return getRoleAccessMeta(user?.role, user?.temporaryAdminClearance);
    }
    return {
      hasAccess: isAdmin,
      isTemporary: false,
      rank: isAdmin ? 3 : 0,
      tierLabel: isAdmin ? "HQ Admin Passcode Session" : "Standard Access",
      badgeText: isAdmin ? "HQ Admin Clearance" : "No Admin Clearance",
      description: "Authenticated HQ administrative sub-strain session.",
    };
  }, [user?.role, user?.temporaryAdminClearance, isAdmin]);

  const isTempTrainee = Boolean(
    user && !hasAdminDbAccess(user.role) && hasActiveTemporaryClearance(user.temporaryAdminClearance)
  );

  const permissions = useMemo<AdminSubStrainPermissions>(() => {
    return {
      viewAllRequisitions: isAuthorized,
      manageEmployees: isAuthorized,
      manageInventory: isAuthorized,
      resetDatabase: isAuthorized && !isTempTrainee && roleMeta.rank >= 2,
      recoverAccounts: isAuthorized,
    };
  }, [isAuthorized, isTempTrainee, roleMeta.rank]);

  // Verify sub-strain clearance against backend API
  useEffect(() => {
    if (!isAuthorized) {
      setServerVerified(false);
      return;
    }

    let cancelled = false;
    fetchAdminSubStrainStatus(user, isAdmin).then((res) => {
      if (!cancelled) {
        setServerVerified(Boolean(res?.success && res?.subStrainActive));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isAuthorized, user?.email, user?.role, isAdmin]);

  // Sync browser URL path to <base>/admin/<subpath> while inside Admin Sub-Strain
  useEffect(() => {
    if (!isAuthorized || typeof window === "undefined") return;
    const targetPath = withBasePath(getAdminPathForTab(activeSubTab));
    if (window.location.pathname !== targetPath) {
      window.history.replaceState({ adminTab: activeSubTab }, "", targetPath);
    }
  }, [activeSubTab, isAuthorized]);

  // Support browser back/forward within /admin/*
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      if (isAdminSubStrainPath(window.location.pathname)) {
        setActiveSubTab(getAdminTabFromPath(window.location.pathname));
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigateSubTab = (tab: AdminSubStrainTab) => {
    setActiveSubTab(tab);
    if (typeof window !== "undefined" && isAuthorized) {
      const targetPath = withBasePath(getAdminPathForTab(tab));
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ adminTab: tab }, "", targetPath);
      }
    }
  };

  const activePath = getAdminPathForTab(activeSubTab);

  return (
    <AdminSubStrainContext.Provider
      value={{
        subStrainActive: isAuthorized,
        isAuthorized,
        serverVerified,
        clearanceRank: roleMeta.rank,
        tierLabel: roleMeta.tierLabel,
        badgeText: roleMeta.badgeText,
        activeSubTab,
        activePath,
        permissions,
        navigateSubTab,
      }}
    >
      {children}
    </AdminSubStrainContext.Provider>
  );
};

export const useAdminSubStrain = (): AdminSubStrainContextValue => {
  const ctx = useContext(AdminSubStrainContext);
  if (!ctx) {
    throw new Error("useAdminSubStrain must be used within AdminSubStrainProvider");
  }
  return ctx;
};
