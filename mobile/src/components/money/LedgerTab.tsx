import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { apiUrl } from "../../lib/apiBaseUrl";
import { clearClientCache, fetchCachedValue } from "../../lib/clientCache";
import {
  formatCurrencyAmount,
  formatIndianAmountInput,
  parseIndianAmountInput,
  useCurrency,
} from "../../providers/CurrencyProvider";
import { useTheme } from "../../providers/ThemeProvider";
import { useAlert } from "../../providers/AlertProvider";
import { DatePickerModal, fullDateLabel, toDateKey } from "../DatePickerModal";
import { ConfirmModal } from "../ConfirmModal";
import {
  BottomSheet,
  DropdownSelect,
  EmptyStateCard,
  TonalCard,
  formatCompactINR,
  useSwipeTabLock,
  useToast,
} from "../ui/NorthPrimitives";
import { LedgerFooterSkeleton, LedgerSkeleton } from "../ui/NorthSkeletons";

export type Transaction = {
  id: string;
  amount: number;
  merchant: string | null;
  timestamp: string;
  type?: string | null;
  transactionType?: string | null;
  paymentMethod?: string | null;
  bankName?: string | null;
  notes?: string | null;
  isClubbed?: boolean;
  clubbedSourceIds?: string;
  clubbedSources?: string;
  category?: { id?: string; name?: string } | null;
  goalId?: string | null;
  goal?: { id?: string; title?: string } | null;
  efClassification?: string | null;
};

type ClubSource = {
  id: string;
  amount: number;
  merchant: string;
  timestamp: string;
  type: string;
  transactionType: string;
  category?: string | null;
  goalId?: string | null;
  goalTitle?: string | null;
};

type QuickTypeFilter = "all" | "expense" | "income" | "clubbed";

const EXTRA_CATEGORIES = [
  "Food",
  "Groceries",
  "Transport",
  "Bills",
  "Utilities",
  "Shopping",
  "Entertainment",
  "Education",
  "Miscellaneous",
  "Rent",
  "Family Support",
  "Maid",
  "Healthcare",
  "Subscription",
  "Travel",
  "Investment",
  "Insurance",
  "Salary",
  "Refund",
];

const ALL_TRANSACTION_TYPES = [
  "Debit",
  "Credit",
  "Salary",
  "Refund",
  "Transfer",
  "Subscription",
  "Income",
  "Expense",
  "CREDIT CARD PURCHASE",
  "CREDIT CARD DEPOSIT",
  "PPF DEPOSIT",
  "PPF WITHDRAWAL",
  "EPF WITHDRAWAL",
  "BROKER DEPOSIT",
  "BROKER WITHDRAWAL",
];

const CREDIT_TYPES = new Set([
  "CREDIT",
  "SALARY",
  "REFUND",
  "INCOME",
  "CREDIT CARD DEPOSIT",
  "PPF DEPOSIT",
  "BROKER WITHDRAWAL",
]);

const PAYMENT_METHODS = ["UPI", "Net Banking", "IMPS", "NEFT", "RTGS", "Card", "Wallet", "Cash"];

const EF_OPTIONS = [
  { value: "AUTO", label: "Auto (Smart rules)" },
  { value: "EXCLUDE_ONE_TIME", label: "Exclude: One-time / Relocation" },
  { value: "EXCLUDE_DEPOSIT", label: "Exclude: Refundable Deposit" },
  { value: "EXCLUDE_INVESTMENT", label: "Exclude: Investment" },
  { value: "EXCLUDE_SELF_TRANSFER", label: "Exclude: Self-Transfer" },
  { value: "INCLUDE_RECURRING", label: "Include: Recurring Commitment" },
  { value: "INCLUDE_VARIABLE", label: "Include: Normal Variable Spend" },
];

const TIME_OPTIONS = [
  { id: "all", label: "All" },
  { id: "today", label: "Today" },
  { id: "last7", label: "7d" },
  { id: "last30", label: "30d" },
  { id: "last90", label: "90d" },
  { id: "this_month", label: "Month" },
  { id: "last_month", label: "Last Mo" },
  { id: "custom", label: "Custom" },
];

function isCreditTx(txType?: string | null, baseType?: string | null): boolean {
  const key = String(txType || baseType || "").toUpperCase();
  return CREDIT_TYPES.has(key);
}

function isGoalEligibleType(txType?: string | null): boolean {
  const key = String(txType || "").toUpperCase();
  if (!key) return true;
  if (CREDIT_TYPES.has(key)) return false;
  return !["TRANSFER", "BROKER DEPOSIT", "PPF DEPOSIT"].includes(key);
}

function iconForCategory(cat?: string | null, isCredit = false): React.ComponentProps<typeof Feather>["name"] {
  const k = (cat || "").toLowerCase();
  if (isCredit || k.includes("salary") || k.includes("income")) return "briefcase";
  if (k.includes("groc") || k.includes("shop")) return "shopping-bag";
  if (k.includes("food") || k.includes("din")) return "coffee";
  if (k.includes("travel") || k.includes("flight")) return "send";
  if (k.includes("util") || k.includes("bill")) return "zap";
  if (k.includes("invest") || k.includes("stock")) return "trending-up";
  if (k.includes("health") || k.includes("med")) return "heart";
  if (k.includes("rent") || k.includes("hous")) return "home";
  if (k.includes("sub")) return "repeat";
  return "credit-card";
}

function dateGroupLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Earlier";
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const txStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - txStart) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function parseClubSources(raw?: string): ClubSource[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ClubSource[]) : [];
  } catch {
    return [];
  }
}

function formatShortDate(raw: string): string {
  const m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return raw;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function formatDateChipLabel(range: string, from: string, to: string): string {
  if (range !== "custom") return range.replace("_", " ");
  if (from && to && from === to) return formatShortDate(from);
  return `${from ? formatShortDate(from) : "…"} → ${to ? formatShortDate(to) : "…"}`;
}

export type InitialLedgerFilters = {
  category?: string;
  goalId?: string;
  dateRange?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
};

export function LedgerTab({
  addTrigger,
  initialFilters,
}: {
  addTrigger: number;
  initialFilters?: InitialLedgerFilters;
}) {
  const { colors } = useTheme();
  const { currencyCode, currencySymbol } = useCurrency();
  const { showToast } = useToast();
  const setSwipeLocked = useSwipeTabLock();
  const { showError } = useAlert();

  // Filter state
  const [searchInput, setSearchInput] = useState(initialFilters?.search || "");
  const [debouncedSearch, setDebouncedSearch] = useState(initialFilters?.search || "");
  const [quickFilter, setQuickFilter] = useState<QuickTypeFilter>("all");
  const [dateRange, setDateRange] = useState(initialFilters?.dateRange || "all");
  const [dateFrom, setDateFrom] = useState(initialFilters?.dateFrom || "");
  const [dateTo, setDateTo] = useState(initialFilters?.dateTo || "");
  const [categoryFilter, setCategoryFilter] = useState(initialFilters?.category || "");
  const [goalFilter, setGoalFilter] = useState(initialFilters?.goalId || "");
  const [merchantFilter, setMerchantFilter] = useState("");
  const [specificTypeFilter, setSpecificTypeFilter] = useState("");
  const [amountMin, setAmountMin] = useState("");
  const [amountMax, setAmountMax] = useState("");

  // Data state
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const [categoryOptions, setCategoryOptions] = useState<string[]>(EXTRA_CATEGORIES);
  const [paymentOptions, setPaymentOptions] = useState<string[]>(PAYMENT_METHODS);
  const [typeOptions, setTypeOptions] = useState<string[]>(ALL_TRANSACTION_TYPES);
  const [goalOptions, setGoalOptions] = useState<Array<{ id: string; title: string }>>([]);

  // Filter sheet state
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftDateRange, setDraftDateRange] = useState("all");
  const [draftDateFrom, setDraftDateFrom] = useState("");
  const [draftDateTo, setDraftDateTo] = useState("");
  const [draftCategory, setDraftCategory] = useState("");
  const [draftMerchant, setDraftMerchant] = useState("");
  const [draftType, setDraftType] = useState("");
  const [draftMin, setDraftMin] = useState("");
  const [draftMax, setDraftMax] = useState("");
  const [datePickerTarget, setDatePickerTarget] = useState<"filterFrom" | "filterTo" | "form" | null>(null);

  // Club mode
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [clubSheetOpen, setClubSheetOpen] = useState(false);
  const [clubMerchant, setClubMerchant] = useState("");
  const [clubCategory, setClubCategory] = useState("Miscellaneous");
  const [clubMethod, setClubMethod] = useState("UPI");
  const [clubBank, setClubBank] = useState("");
  const [clubType, setClubType] = useState("Debit");
  const [clubGoalId, setClubGoalId] = useState("");
  const [clubNotes, setClubNotes] = useState("");
  const [clubbing, setClubbing] = useState(false);

  // Add / Edit Transaction sheet
  const [formOpen, setFormOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [formAmount, setFormAmount] = useState("");
  const [formMerchant, setFormMerchant] = useState("");
  const [formCategory, setFormCategory] = useState("Miscellaneous");
  const [formMethod, setFormMethod] = useState("UPI");
  const [formBank, setFormBank] = useState("");
  const [formType, setFormType] = useState("Debit");
  const [formGoalId, setFormGoalId] = useState("");
  const [formEfClass, setFormEfClass] = useState("AUTO");
  const [formDateKey, setFormDateKey] = useState(toDateKey(new Date()));
  const [formHour, setFormHour] = useState(String(new Date().getHours()).padStart(2, "0"));
  const [formMinute, setFormMinute] = useState(String(new Date().getMinutes()).padStart(2, "0"));
  const [formNotes, setFormNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [separatingId, setSeparatingId] = useState<string | null>(null);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<Transaction | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Sync incoming route params during render without cascading effects
  const filterSig = `${initialFilters?.category ?? ""}|${initialFilters?.goalId ?? ""}|${initialFilters?.dateRange ?? ""}|${initialFilters?.dateFrom ?? ""}|${initialFilters?.dateTo ?? ""}|${initialFilters?.search ?? ""}`;
  const [prevFilterSig, setPrevFilterSig] = useState(filterSig);
  if (filterSig !== prevFilterSig) {
    setPrevFilterSig(filterSig);
    if (initialFilters?.category !== undefined) setCategoryFilter(initialFilters.category || "");
    if (initialFilters?.goalId !== undefined) setGoalFilter(initialFilters.goalId || "");
    if (initialFilters?.dateRange !== undefined) setDateRange(initialFilters.dateRange || "all");
    if (initialFilters?.dateFrom !== undefined) setDateFrom(initialFilters.dateFrom || "");
    if (initialFilters?.dateTo !== undefined) setDateTo(initialFilters.dateTo || "");
    if (initialFilters?.search !== undefined) {
      const nextSearch = initialFilters.search || "";
      setSearchInput(nextSearch);
      setDebouncedSearch(nextSearch);
    }
  }

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 320);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Load categories & options
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [cats, opts] = await Promise.all([
          fetchCachedValue("transactions:categories", async () => {
            const res = await fetch(apiUrl("/api/categories"));
            if (!res.ok) return [] as Array<{ name: string }>;
            const json = await res.json();
            return Array.isArray(json) ? json : (json.data ?? []);
          }),
          fetchCachedValue(
            "transactions:options",
            async () => {
              const res = await fetch(apiUrl("/api/transactions/options"));
              if (!res.ok) return { transactionTypes: [], paymentMethods: [], goals: [] };
              return res.json();
            },
            { ttlMs: 60_000 },
          ),
        ]);
        if (!mounted) return;
        const catNames = (cats as Array<{ name?: string }>)
          .map((c) => c?.name)
          .filter((n): n is string => Boolean(n));
        setCategoryOptions(Array.from(new Set([...catNames, ...EXTRA_CATEGORIES])).sort());
        if (Array.isArray(opts?.paymentMethods)) {
          setPaymentOptions(Array.from(new Set([...PAYMENT_METHODS, ...opts.paymentMethods.filter(Boolean)])));
        }
        if (Array.isArray(opts?.transactionTypes)) {
          setTypeOptions(Array.from(new Set([...ALL_TRANSACTION_TYPES, ...opts.transactionTypes.filter(Boolean)])));
        }
        if (Array.isArray(opts?.goals)) {
          setGoalOptions(opts.goals);
        }
      } catch {
        // Fallback options already set.
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const loadList = useCallback(
    async (targetPage = 1, append = false) => {
      try {
        if (targetPage === 1 && !append) setError(null);
        const url = new URL(apiUrl("/api/transactions/list"));
        url.searchParams.set("page", String(targetPage));
        url.searchParams.set("pageSize", "50");
        if (debouncedSearch) url.searchParams.set("search", debouncedSearch);
        if (merchantFilter) url.searchParams.set("merchant", merchantFilter);
        if (categoryFilter) url.searchParams.set("category", categoryFilter);
        if (goalFilter) url.searchParams.set("goalId", goalFilter);
        if (dateRange && dateRange !== "all") url.searchParams.set("dateRange", dateRange);
        if (dateRange === "custom") {
          if (dateFrom) url.searchParams.set("dateFrom", dateFrom);
          if (dateTo) url.searchParams.set("dateTo", dateTo);
        }
        if (amountMin) url.searchParams.set("amountMin", parseIndianAmountInput(amountMin));
        if (amountMax) url.searchParams.set("amountMax", parseIndianAmountInput(amountMax));

        const effectiveType =
          specificTypeFilter ||
          (quickFilter === "expense"
            ? "expense"
            : quickFilter === "income"
              ? "income"
              : "");
        if (effectiveType) url.searchParams.set("type", effectiveType);

        const res = await fetch(url.toString());
        if (!res.ok) throw new Error("Failed to load transactions");
        const payload = await res.json();
        const rows = (payload.transactions ?? payload.data ?? []) as Transaction[];
        setTransactions((prev) => (append ? [...prev, ...rows] : rows));
        setPage(payload.page ?? targetPage);
        setTotalPages(payload.totalPages ?? 1);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load transactions");
      } finally {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
        loadingMoreRef.current = false;
      }
    },
    [
      debouncedSearch,
      merchantFilter,
      categoryFilter,
      goalFilter,
      dateRange,
      dateFrom,
      dateTo,
      amountMin,
      amountMax,
      specificTypeFilter,
      quickFilter,
    ],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      setLoading(true);
      void loadList(1, false);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadList]);

  // Open Add Transaction when header '+' tapped
  const lastAddTriggerRef = useRef(addTrigger);
  const openAddSheet = useCallback(() => {
    const now = new Date();
    setEditingTx(null);
    setFormAmount("");
    setFormMerchant("");
    setFormCategory("Miscellaneous");
    setFormMethod("UPI");
    setFormBank("");
    setFormType("Debit");
    setFormGoalId("");
    setFormEfClass("AUTO");
    setFormDateKey(toDateKey(now));
    setFormHour(String(now.getHours()).padStart(2, "0"));
    setFormMinute(String(now.getMinutes()).padStart(2, "0"));
    setFormNotes("");
    setFormOpen(true);
  }, []);

  useEffect(() => {
    if (addTrigger > lastAddTriggerRef.current) {
      lastAddTriggerRef.current = addTrigger;
      openAddSheet();
    }
  }, [addTrigger, openAddSheet]);

  const openEditSheet = (tx: Transaction) => {
    const d = new Date(tx.timestamp);
    setEditingTx(tx);
    setFormAmount(formatIndianAmountInput(String(tx.amount ?? "")));
    setFormMerchant(tx.merchant || "");
    setFormCategory(tx.category?.name || "Miscellaneous");
    setFormMethod(tx.paymentMethod || "UPI");
    setFormBank(tx.bankName || "");
    setFormType(tx.transactionType || tx.type || "Debit");
    setFormGoalId(tx.goalId || "");
    setFormEfClass(tx.efClassification || "AUTO");
    if (!Number.isNaN(d.getTime())) {
      setFormDateKey(toDateKey(d));
      setFormHour(String(d.getHours()).padStart(2, "0"));
      setFormMinute(String(d.getMinutes()).padStart(2, "0"));
    }
    setFormNotes(tx.notes || "");
    setFormOpen(true);
  };

  const handleSaveTx = async () => {
    const numericAmt = Number(parseIndianAmountInput(formAmount));
    if (!Number.isFinite(numericAmt) || numericAmt <= 0 || !formMerchant.trim()) {
      showError("Invalid Entry", "Please enter a valid positive amount and merchant name.");
      return;
    }

    const [yy, mm, dd] = formDateKey.split("-").map(Number);
    const tsDate = new Date(yy, (mm || 1) - 1, dd || 1, Number(formHour) || 0, Number(formMinute) || 0);
    const eligibleGoal = isGoalEligibleType(formType);

    setSaving(true);
    try {
      if (editingTx) {
        const res = await fetch(apiUrl(`/api/transactions/${editingTx.id}`), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: numericAmt,
            merchant: formMerchant.trim(),
            category: formCategory,
            paymentMethod: formMethod || null,
            bankName: formBank.trim() || null,
            transactionType: formType,
            goalId: eligibleGoal && formGoalId ? formGoalId : null,
            efClassification: formEfClass || "AUTO",
            timestamp: tsDate.toISOString(),
            notes: formNotes.trim() || null,
          }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.error || "Failed to update transaction");
        showToast("Transaction updated", "success");
      } else {
        const res = await fetch(apiUrl("/api/transactions"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: numericAmt,
            merchant: formMerchant.trim(),
            category: formCategory,
            paymentMethod: formMethod || undefined,
            bankName: formBank.trim() || undefined,
            transactionType: formType,
            goalId: eligibleGoal && formGoalId ? formGoalId : undefined,
            efClassification: formEfClass !== "AUTO" ? formEfClass : undefined,
            timestamp: tsDate.toISOString(),
            notes: formNotes.trim() || undefined,
            source: "manual",
            confidence: 1,
          }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.error || "Failed to add transaction");
        showToast("Transaction added", "success");
      }
      clearClientCache();
      setFormOpen(false);
      void loadList(1, false);
    } catch (e) {
      showError("Save Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(apiUrl(`/api/transactions/${deleteTarget.id}`), { method: "DELETE" });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error || "Failed to delete transaction");
      clearClientCache();
      setDeleteTarget(null);
      setFormOpen(false);
      showToast("Transaction deleted");
      void loadList(1, false);
    } catch (e) {
      showError("Delete Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setDeleting(true);
    try {
      const res = await fetch(apiUrl("/api/transactions/bulk"), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error || "Failed to delete selected transactions");
      const deletedCount = payload?.deleted ?? selectedIds.length;
      clearClientCache();
      setBulkDeleteOpen(false);
      setSelectMode(false);
      setSelectedIds([]);
      showToast(`Deleted ${deletedCount} transaction${deletedCount === 1 ? "" : "s"}`);
      void loadList(1, false);
    } catch (e) {
      showError("Delete Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  const openClubSheet = () => {
    const picked = transactions.filter((t) => selectedIds.includes(t.id));
    if (picked.length < 2) return;
    setClubMerchant(`${picked[0].merchant || "Group"} + ${picked.length - 1} more`);
    setClubCategory(picked[0].category?.name || "Miscellaneous");
    setClubMethod(picked[0].paymentMethod || "UPI");
    setClubBank(picked[0].bankName || "");
    setClubType(picked[0].transactionType || picked[0].type || "Debit");
    setClubGoalId(picked[0].goalId || "");
    setClubNotes("");
    setClubSheetOpen(true);
  };

  const handleConfirmClub = async () => {
    if (selectedIds.length < 2 || !clubMerchant.trim()) return;
    setClubbing(true);
    try {
      const res = await fetch(apiUrl("/api/transactions/club"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactionIds: selectedIds,
          merchant: clubMerchant.trim(),
          category: clubCategory,
          paymentMethod: clubMethod,
          bankName: clubBank.trim(),
          transactionType: clubType,
          goalId: isGoalEligibleType(clubType) && clubGoalId ? clubGoalId : null,
          notes: clubNotes.trim(),
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error || "Failed to club transactions");
      clearClientCache();
      setClubSheetOpen(false);
      setSelectMode(false);
      setSelectedIds([]);
      showToast(`Clubbed ${selectedIds.length} transactions`, "success");
      void loadList(1, false);
    } catch (e) {
      showError("Club Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setClubbing(false);
    }
  };

  const handleSeparateSource = async (clubId: string, source: ClubSource) => {
    setSeparatingId(source.id);
    try {
      const res = await fetch(apiUrl(`/api/transactions/club/${clubId}/separate`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: source.id,
          transactionType: source.transactionType || source.type,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error || "Failed to separate transaction");
      clearClientCache();
      setFormOpen(false);
      showToast(`Separated ${source.merchant}`, "success");
      void loadList(1, false);
    } catch (e) {
      showError("Separate Failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSeparatingId(null);
    }
  };

  const visibleTransactions = useMemo(() => {
    if (quickFilter === "clubbed") {
      return transactions.filter((t) => Boolean(t.isClubbed));
    }
    return transactions;
  }, [transactions, quickFilter]);

  type TxGroup = { key: string; label: string; txs: Transaction[] };

  const txGroups = useMemo<TxGroup[]>(() => {
    const out: TxGroup[] = [];
    for (const tx of visibleTransactions) {
      const grp = dateGroupLabel(tx.timestamp);
      const last = out[out.length - 1];
      if (last && last.label === grp) {
        last.txs.push(tx);
      } else {
        out.push({ key: `grp-${grp}-${tx.id}`, label: grp, txs: [tx] });
      }
    }
    return out;
  }, [visibleTransactions]);

  const timeDropdownOptions = useMemo(
    () => TIME_OPTIONS.map((opt) => ({ value: opt.id, label: opt.id === "custom" ? "Custom Range" : opt.label })),
    [],
  );
  const filterCategoryOptions = useMemo(
    () => [{ value: "", label: "All categories" }, ...categoryOptions.map((c) => ({ value: c, label: c }))],
    [categoryOptions],
  );
  const filterTypeOptions = useMemo(
    () => [{ value: "", label: "Any type" }, ...typeOptions.map((t) => ({ value: t, label: t }))],
    [typeOptions],
  );
  const formCategoryOptions = useMemo(
    () => categoryOptions.map((c) => ({ value: c, label: c })),
    [categoryOptions],
  );
  const formTypeOptions = useMemo(
    () => typeOptions.map((t) => ({ value: t, label: t })),
    [typeOptions],
  );
  const formPaymentOptions = useMemo(
    () => paymentOptions.map((m) => ({ value: m, label: m })),
    [paymentOptions],
  );
  const efDropdownOptions = useMemo(
    () => EF_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
    [],
  );

  const activeFilterCount =
    (dateRange !== "all" ? 1 : 0) +
    (categoryFilter ? 1 : 0) +
    (goalFilter ? 1 : 0) +
    (merchantFilter ? 1 : 0) +
    (specificTypeFilter ? 1 : 0) +
    (amountMin || amountMax ? 1 : 0) +
    (quickFilter !== "all" ? 1 : 0);

  const activeGoalTitle = useMemo(() => {
    if (!goalFilter) return "";
    return (
      goalOptions.find((g) => g.id === goalFilter)?.title ||
      transactions.find((t) => t.goalId === goalFilter)?.goal?.title ||
      "Goal"
    );
  }, [goalFilter, goalOptions, transactions]);

  const selectableGoals = useMemo(() => {
    const linked = editingTx?.goal;
    if (linked?.id && !goalOptions.some((g) => g.id === linked.id)) {
      return [...goalOptions, { id: linked.id, title: `${linked.title || "Goal"} (Completed)` }];
    }
    return goalOptions;
  }, [editingTx, goalOptions]);

  const goalDropdownOptions = useMemo(
    () => [{ value: "", label: "None" }, ...selectableGoals.map((g) => ({ value: g.id, label: g.title }))],
    [selectableGoals],
  );

  const clubSources = editingTx?.isClubbed ? parseClubSources(editingTx.clubbedSources) : [];

  const openFilterSheet = () => {
    setDraftDateRange(dateRange);
    setDraftDateFrom(dateFrom);
    setDraftDateTo(dateTo);
    setDraftCategory(categoryFilter);
    setDraftMerchant(merchantFilter);
    setDraftType(specificTypeFilter);
    setDraftMin(amountMin);
    setDraftMax(amountMax);
    setFilterOpen(true);
  };

  const resetAllFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setQuickFilter("all");
    setDateRange("all");
    setDateFrom("");
    setDateTo("");
    setCategoryFilter("");
    setGoalFilter("");
    setMerchantFilter("");
    setSpecificTypeFilter("");
    setAmountMin("");
    setAmountMax("");
  };

  const hasActiveChips = Boolean(goalFilter || categoryFilter || dateRange !== "all" || amountMin || amountMax);

  const renderHeader = () => (
    <View style={{ gap: 10, marginBottom: 8 }}>
      {/* Search + Filter row */}
      <View style={styles.searchRow}>
        <View style={[styles.searchBox, { backgroundColor: colors.bgSurface }]}>
          <Feather name="search" size={15} color={colors.textMuted} />
          <TextInput
            value={searchInput}
            onChangeText={setSearchInput}
            placeholder="Search merchant, notes, bank"
            placeholderTextColor={colors.textMuted}
            style={[styles.searchInput, { color: colors.textPrimary }]}
            returnKeyType="search"
          />
          {searchInput ? (
            <Pressable onPress={() => setSearchInput("")}>
              <Feather name="x" size={14} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <Pressable
          onPress={openFilterSheet}
          accessibilityLabel="Filters"
          style={[
            styles.iconChip,
            {
              backgroundColor: activeFilterCount > 0 ? colors.accentContainer : colors.bgSurface,
            },
          ]}
        >
          <Feather
            name="sliders"
            size={15}
            color={activeFilterCount > 0 ? colors.accentContainerText : colors.textSecondary}
          />
          {activeFilterCount > 0 ? (
            <Text style={[styles.chipCount, { color: colors.accentContainerText }]}>
              {activeFilterCount}
            </Text>
          ) : null}
        </Pressable>
      </View>

      {/* Active filter chips when present */}
      {hasActiveChips ? (
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
          onTouchStart={() => setSwipeLocked(true)}
          onTouchEnd={() => setSwipeLocked(false)}
          onTouchCancel={() => setSwipeLocked(false)}
          onScrollEndDrag={() => setSwipeLocked(false)}
          onMomentumScrollEnd={() => setSwipeLocked(false)}
        >
          {goalFilter ? (
            <Pressable
              onPress={() => setGoalFilter("")}
              style={[styles.activeChip, { backgroundColor: colors.accentContainer }]}
            >
              <Feather name="target" size={12} color={colors.accentContainerText} />
              <Text style={[styles.activeChipText, { color: colors.accentContainerText }]}>{activeGoalTitle}</Text>
              <Feather name="x" size={12} color={colors.accentContainerText} />
            </Pressable>
          ) : null}
          {categoryFilter ? (
            <Pressable
              onPress={() => setCategoryFilter("")}
              style={[styles.activeChip, { backgroundColor: colors.accentContainer }]}
            >
              <Text style={[styles.activeChipText, { color: colors.accentContainerText }]}>{categoryFilter}</Text>
              <Feather name="x" size={12} color={colors.accentContainerText} />
            </Pressable>
          ) : null}
          {dateRange !== "all" ? (
            <Pressable
              onPress={() => {
                setDateRange("all");
                setDateFrom("");
                setDateTo("");
              }}
              style={[styles.activeChip, { backgroundColor: colors.accentContainer }]}
            >
              <Text
                numberOfLines={1}
                style={[styles.activeChipText, { color: colors.accentContainerText }]}
              >
                {formatDateChipLabel(dateRange, dateFrom, dateTo)}
              </Text>
              <Feather name="x" size={12} color={colors.accentContainerText} />
            </Pressable>
          ) : null}
          {amountMin || amountMax ? (
            <Pressable
              onPress={() => {
                setAmountMin("");
                setAmountMax("");
              }}
              style={[styles.activeChip, { backgroundColor: colors.accentContainer }]}
            >
              <Text style={[styles.activeChipText, { color: colors.accentContainerText }]}>
                {amountMin ? formatCompactINR(Number(parseIndianAmountInput(amountMin)), currencyCode) : `${currencySymbol}0`}–
                {amountMax ? formatCompactINR(Number(parseIndianAmountInput(amountMax)), currencyCode) : "∞"}
              </Text>
              <Feather name="x" size={12} color={colors.accentContainerText} />
            </Pressable>
          ) : null}
        </ScrollView>
      ) : null}

      {/* Full-width equal quick type pills */}
      <View style={styles.quickRow}>
        {(["all", "expense", "income", "clubbed"] as QuickTypeFilter[]).map((f) => {
          const active = quickFilter === f;
          return (
            <Pressable
              key={f}
              onPress={() => {
                setQuickFilter(f);
                if (f === "expense" || f === "income") setSpecificTypeFilter("");
              }}
              style={[
                styles.quickPill,
                { backgroundColor: active ? colors.bgElevated : colors.bgSurface },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.quickPillText,
                  { color: active ? colors.textPrimary : colors.textMuted },
                ]}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Long-press selection bar */}
      {selectMode ? (
        <TonalCard style={[styles.selectBar, { backgroundColor: colors.bgElevated }]}>
          <View style={styles.selectBarTop}>
            <Text style={[styles.selectCount, { color: colors.textPrimary }]}>
              {selectedIds.length} selected
            </Text>
            <Pressable
              onPress={() => {
                setSelectMode(false);
                setSelectedIds([]);
              }}
            >
              <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 12, fontWeight: "600" }}>
                Done
              </Text>
            </Pressable>
          </View>
          <View style={styles.twoCol}>
            <Pressable
              disabled={selectedIds.length < 2}
              onPress={openClubSheet}
              style={[
                styles.selectActionBtn,
                {
                  backgroundColor: selectedIds.length >= 2 ? colors.accentContainer : colors.bgSurface,
                  opacity: selectedIds.length >= 2 ? 1 : 0.45,
                },
              ]}
            >
              <Feather name="layers" size={14} color={colors.accentContainerText} />
              <Text style={[styles.selectActionText, { color: colors.accentContainerText }]}>
                Club
              </Text>
            </Pressable>
            <Pressable
              disabled={selectedIds.length === 0}
              onPress={() => setBulkDeleteOpen(true)}
              style={[
                styles.selectActionBtn,
                {
                  backgroundColor: colors.negSoft,
                  opacity: selectedIds.length > 0 ? 1 : 0.45,
                },
              ]}
            >
              <Feather name="trash-2" size={14} color={colors.neg} />
              <Text style={[styles.selectActionText, { color: colors.neg }]}>
                Delete
              </Text>
            </Pressable>
          </View>
        </TonalCard>
      ) : null}

      {error ? (
        <TonalCard style={[styles.errorCard, { backgroundColor: colors.negSoft }]}>
          <Text style={{ color: colors.neg, fontFamily: "Inter", fontSize: 12 }}>{error}</Text>
        </TonalCard>
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      {loading && transactions.length === 0 ? (
        <LedgerSkeleton />
      ) : (
        <FlatList
          data={txGroups}
          keyExtractor={(item) => item.key}
          ListHeaderComponent={renderHeader}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void loadList(1, false);
              }}
              tintColor={colors.accent}
            />
          }
          ListEmptyComponent={
            <EmptyStateCard
              icon="inbox"
              message="No matching transactions."
              actionLabel={activeFilterCount > 0 ? "Clear filters" : "Add transaction"}
              onAction={activeFilterCount > 0 ? resetAllFilters : openAddSheet}
            />
          }
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (loading || loadingMoreRef.current || page >= totalPages) return;
            loadingMoreRef.current = true;
            setLoadingMore(true);
            void loadList(page + 1, true);
          }}
          ListFooterComponent={loadingMore ? <LedgerFooterSkeleton /> : null}
          renderItem={({ item: group }) => (
            <View style={{ marginBottom: 4 }}>
              <Text style={[styles.groupHeader, { color: colors.textMuted }]}>{group.label}</Text>
              <TonalCard style={styles.groupCard}>
                {group.txs.map((tx, idx) => {
                  const credit = isCreditTx(tx.transactionType, tx.type);
                  const selected = selectedIds.includes(tx.id);
                  const clubCount = tx.isClubbed ? parseClubSources(tx.clubbedSources).length : 0;

                  return (
                    <Pressable
                      key={tx.id}
                      delayLongPress={260}
                      onLongPress={() => {
                        setSelectMode(true);
                        setSelectedIds((prev) => (prev.includes(tx.id) ? prev : [...prev, tx.id]));
                      }}
                      onPress={() => {
                        if (selectMode) {
                          setSelectedIds((prev) =>
                            prev.includes(tx.id) ? prev.filter((x) => x !== tx.id) : [...prev, tx.id],
                          );
                        } else {
                          openEditSheet(tx);
                        }
                      }}
                      style={({ pressed }) => [
                        styles.txRow,
                        idx < group.txs.length - 1
                          ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider }
                          : null,
                        {
                          backgroundColor: selected ? colors.accentSoft : "transparent",
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      {selectMode ? (
                        <View
                          style={[
                            styles.checkbox,
                            selected
                              ? { backgroundColor: colors.accent, borderColor: colors.accent }
                              : { borderColor: colors.textMuted },
                          ]}
                        >
                          {selected ? <Feather name="check" size={12} color={colors.accentOn} /> : null}
                        </View>
                      ) : (
                        <View style={[styles.txIcon, { backgroundColor: colors.bgElevated }]}>
                          <Feather
                            name={tx.isClubbed ? "layers" : iconForCategory(tx.category?.name, credit)}
                            size={16}
                            color={credit ? colors.pos : colors.textSecondary}
                          />
                        </View>
                      )}

                      <View style={{ flex: 1, minWidth: 0 }}>
                        <View style={styles.txTitleRow}>
                          <Text style={[styles.txMerchant, { color: colors.textPrimary }]} numberOfLines={1}>
                            {tx.merchant || "Unknown Merchant"}
                          </Text>
                          {tx.isClubbed ? (
                            <View style={[styles.clubBadge, { backgroundColor: colors.accentSoft }]}>
                              <Text style={[styles.clubBadgeText, { color: colors.accent }]}>
                                {clubCount || "Club"}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <View style={styles.txMetaRow}>
                          <Text style={[styles.txMeta, { color: colors.textMuted }]} numberOfLines={1}>
                            {tx.category?.name || "Uncategorized"}
                            {tx.paymentMethod ? ` · ${tx.paymentMethod}` : ""}
                          </Text>
                          {tx.goal ? (
                            <View style={[styles.tagPill, { backgroundColor: colors.accentSoft }]}>
                              <Feather name="target" size={10} color={colors.accent} />
                              <Text style={[styles.tagPillText, { color: colors.accent }]} numberOfLines={1}>
                                {tx.goal.title}
                              </Text>
                            </View>
                          ) : null}
                          {tx.efClassification && tx.efClassification !== "AUTO" ? (
                            <View style={[styles.tagPill, { backgroundColor: colors.warnSoft }]}>
                              <Text style={[styles.tagPillText, { color: colors.warn }]}>
                                EF: {tx.efClassification.replace(/^(EXCLUDE|INCLUDE)_/, "").replace(/_/g, " ")}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      </View>

                      <Text style={[styles.txAmount, { color: credit ? colors.pos : colors.textPrimary }]}>
                        {credit ? "+" : "-"}
                        {formatCurrencyAmount(tx.amount, currencyCode)}
                      </Text>
                    </Pressable>
                  );
                })}
              </TonalCard>
            </View>
          )}
        />
      )}

      {/* Filter Sheet */}
      <BottomSheet
        visible={filterOpen}
        title="Filter Transactions"
        subtitle="Time range, type, category, merchant & amount"
        onClose={() => setFilterOpen(false)}
      >
        <View style={styles.formGap}>
          <DropdownSelect
            label="Time range"
            value={draftDateRange}
            options={timeDropdownOptions}
            onChange={setDraftDateRange}
          />

          {draftDateRange === "custom" ? (
            <View style={styles.twoCol}>
              <Pressable
                onPress={() => setDatePickerTarget("filterFrom")}
                style={[styles.inputBox, { backgroundColor: colors.bgElevated, flex: 1 }]}
              >
                <Text style={[styles.smallHint, { color: colors.textMuted }]}>From</Text>
                <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13 }}>
                  {draftDateFrom ? fullDateLabel(draftDateFrom) : "Select date"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setDatePickerTarget("filterTo")}
                style={[styles.inputBox, { backgroundColor: colors.bgElevated, flex: 1 }]}
              >
                <Text style={[styles.smallHint, { color: colors.textMuted }]}>To</Text>
                <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13 }}>
                  {draftDateTo ? fullDateLabel(draftDateTo) : "Select date"}
                </Text>
              </Pressable>
            </View>
          ) : null}

          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Merchant</Text>
            <TextInput
              value={draftMerchant}
              onChangeText={setDraftMerchant}
              placeholder="Exact or partial merchant name"
              placeholderTextColor={colors.textMuted}
              style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>

          <DropdownSelect
            label="Category"
            value={draftCategory}
            options={filterCategoryOptions}
            onChange={setDraftCategory}
          />

          <DropdownSelect
            label="Specific Type"
            value={draftType}
            options={filterTypeOptions}
            onChange={setDraftType}
          />

          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Amount range ({currencySymbol})</Text>
          <View style={styles.twoCol}>
            <TextInput
              value={draftMin}
              onChangeText={(t) => setDraftMin(formatIndianAmountInput(t))}
              placeholder={`Min ${currencySymbol}`}
              placeholderTextColor={colors.textMuted}
              keyboardType="numeric"
              style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary, flex: 1 }]}
            />
            <TextInput
              value={draftMax}
              onChangeText={(t) => setDraftMax(formatIndianAmountInput(t))}
              placeholder={`Max ${currencySymbol}`}
              placeholderTextColor={colors.textMuted}
              keyboardType="numeric"
              style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary, flex: 1 }]}
            />
          </View>

          <View style={[styles.twoCol, { marginTop: 6 }]}>
            <Pressable
              onPress={() => {
                resetAllFilters();
                setFilterOpen(false);
              }}
              style={[styles.secondaryBtn, { backgroundColor: colors.bgElevated }]}
            >
              <Text style={[styles.secondaryBtnText, { color: colors.textSecondary }]}>Reset</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setDateRange(draftDateRange);
                setDateFrom(draftDateFrom);
                setDateTo(draftDateTo);
                setCategoryFilter(draftCategory);
                setMerchantFilter(draftMerchant.trim());
                setSpecificTypeFilter(draftType);
                setAmountMin(draftMin);
                setAmountMax(draftMax);
                setFilterOpen(false);
              }}
              style={[styles.primaryCta, { backgroundColor: colors.ctaBg, flex: 2 }]}
            >
              <Text style={[styles.primaryCtaText, { color: colors.ctaText }]}>Apply Filters</Text>
            </Pressable>
          </View>
        </View>
      </BottomSheet>

      {/* Add / Edit Transaction Sheet — Complete Fields */}
      <BottomSheet
        visible={formOpen}
        title={editingTx ? "Edit Transaction" : "New Transaction"}
        subtitle="Updates ledger, balance, goal spend & EF burn rules"
        onClose={() => setFormOpen(false)}
      >
        <View style={styles.formGap}>
          <View style={styles.twoCol}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Amount ({currencySymbol}) *</Text>
              <TextInput
                value={formAmount}
                onChangeText={(t) => setFormAmount(formatIndianAmountInput(t))}
                placeholder="0"
                placeholderTextColor={colors.textMuted}
                keyboardType="decimal-pad"
                style={[styles.textInput, styles.amountInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
              />
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Date & Time</Text>
              <Pressable
                onPress={() => setDatePickerTarget("form")}
                style={[styles.textInput, { backgroundColor: colors.bgElevated, justifyContent: "center" }]}
              >
                <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 12 }} numberOfLines={1}>
                  {fullDateLabel(formDateKey)} · {formHour}:{formMinute}
                </Text>
              </Pressable>
            </View>
          </View>

          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Merchant *</Text>
            <TextInput
              value={formMerchant}
              onChangeText={setFormMerchant}
              placeholder="e.g. Swiggy, HDFC Rent, Uber"
              placeholderTextColor={colors.textMuted}
              style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>

          <DropdownSelect
            label="Transaction Type"
            value={formType}
            options={formTypeOptions}
            onChange={(tp) => {
              setFormType(tp);
              if (!isGoalEligibleType(tp)) setFormGoalId("");
            }}
          />

          <DropdownSelect
            label="Category"
            value={formCategory}
            options={formCategoryOptions}
            onChange={setFormCategory}
          />

          <DropdownSelect
            label="Payment Method"
            value={formMethod}
            options={formPaymentOptions}
            onChange={setFormMethod}
          />

          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Bank / Account Name</Text>
            <TextInput
              value={formBank}
              onChangeText={setFormBank}
              placeholder="e.g. HDFC Bank, ICICI, Axis"
              placeholderTextColor={colors.textMuted}
              style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>

          <DropdownSelect
            label={isGoalEligibleType(formType) ? "Tag to Goal" : "Tag to Goal (expenses only)"}
            value={formGoalId}
            options={goalDropdownOptions}
            disabled={!isGoalEligibleType(formType)}
            onChange={setFormGoalId}
          />

          <DropdownSelect
            label="EF Burn Classification"
            value={formEfClass}
            options={efDropdownOptions}
            onChange={setFormEfClass}
          />

          <View style={{ gap: 6 }}>
            <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>Notes</Text>
            <TextInput
              value={formNotes}
              onChangeText={setFormNotes}
              placeholder="Optional note"
              placeholderTextColor={colors.textMuted}
              multiline
              style={[styles.textInput, styles.notesInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
            />
          </View>

          <Pressable
            disabled={saving}
            onPress={() => void handleSaveTx()}
            style={[styles.primaryCta, { backgroundColor: colors.ctaBg, opacity: saving ? 0.6 : 1 }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.primaryCtaText, { color: colors.ctaText }]}>
                {editingTx ? "Save Changes" : "Save Transaction"}
              </Text>
            )}
          </Pressable>

          {editingTx && clubSources.length > 0 ? (
            <View style={[styles.clubSection, { borderTopColor: colors.divider }]}>
              <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
                Original clubbed items ({clubSources.length})
              </Text>
              <View style={[styles.originalsBox, { backgroundColor: colors.bgElevated }]}>
                {clubSources.map((src) => (
                  <View key={src.id} style={[styles.originalRow, { borderBottomColor: colors.divider }]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ color: colors.textPrimary, fontFamily: "Inter", fontSize: 13 }} numberOfLines={1}>
                        {src.merchant}
                      </Text>
                      <Text style={{ color: colors.textMuted, fontFamily: "Inter", fontSize: 11 }}>
                        {formatCurrencyAmount(src.amount, currencyCode)} · {src.transactionType || src.type}
                      </Text>
                    </View>
                    <Pressable
                      disabled={separatingId === src.id}
                      onPress={() => void handleSeparateSource(editingTx.id, src)}
                      style={[styles.sepBtn, { backgroundColor: colors.bgSurface }]}
                    >
                      {separatingId === src.id ? (
                        <ActivityIndicator size="small" color={colors.accent} />
                      ) : (
                        <Text style={{ color: colors.accent, fontFamily: "Inter", fontSize: 11, fontWeight: "600" }}>
                          Separate
                        </Text>
                      )}
                    </Pressable>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {editingTx ? (
            <Pressable
              onPress={() => setDeleteTarget(editingTx)}
              style={[styles.deleteBtn, { backgroundColor: colors.negSoft }]}
            >
              <Text style={[styles.deleteBtnText, { color: colors.neg }]}>Delete Transaction</Text>
            </Pressable>
          ) : null}
        </View>
      </BottomSheet>

      {/* Club Selected Sheet */}
      <BottomSheet
        visible={clubSheetOpen}
        title={`Club ${selectedIds.length} Transactions`}
        subtitle="Combine selected entries into one grouped record"
        onClose={() => setClubSheetOpen(false)}
      >
        <View style={styles.formGap}>
          <TextInput
            value={clubMerchant}
            onChangeText={setClubMerchant}
            placeholder="Merged merchant label"
            placeholderTextColor={colors.textMuted}
            style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
          <DropdownSelect
            label="Category"
            value={clubCategory}
            options={formCategoryOptions}
            onChange={setClubCategory}
          />
          <DropdownSelect
            label="Type"
            value={clubType}
            options={formTypeOptions}
            onChange={(tp) => {
              setClubType(tp);
              if (!isGoalEligibleType(tp)) setClubGoalId("");
            }}
          />
          <DropdownSelect
            label="Payment Method"
            value={clubMethod}
            options={formPaymentOptions}
            onChange={setClubMethod}
          />
          <DropdownSelect
            label={isGoalEligibleType(clubType) ? "Tag to Goal" : "Tag to Goal (expenses only)"}
            value={clubGoalId}
            options={goalDropdownOptions}
            disabled={!isGoalEligibleType(clubType)}
            onChange={setClubGoalId}
          />
          <TextInput
            value={clubBank}
            onChangeText={setClubBank}
            placeholder="Bank name (optional)"
            placeholderTextColor={colors.textMuted}
            style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
          <TextInput
            value={clubNotes}
            onChangeText={setClubNotes}
            placeholder="Notes (optional)"
            placeholderTextColor={colors.textMuted}
            style={[styles.textInput, { backgroundColor: colors.bgElevated, color: colors.textPrimary }]}
          />
          <Pressable
            disabled={clubbing}
            onPress={() => void handleConfirmClub()}
            style={[styles.primaryCta, { backgroundColor: colors.ctaBg }]}
          >
            {clubbing ? (
              <ActivityIndicator size="small" color={colors.ctaText} />
            ) : (
              <Text style={[styles.primaryCtaText, { color: colors.ctaText }]}>Confirm Club</Text>
            )}
          </Pressable>
        </View>
      </BottomSheet>

      <DatePickerModal
        visible={datePickerTarget !== null}
        initialDate={
          datePickerTarget === "filterFrom"
            ? draftDateFrom
            : datePickerTarget === "filterTo"
              ? draftDateTo
              : formDateKey
        }
        withTime={datePickerTarget === "form"}
        initialHour={formHour}
        initialMinute={formMinute}
        onClose={() => setDatePickerTarget(null)}
        onSelect={(key, hh, mm) => {
          if (datePickerTarget === "filterFrom") setDraftDateFrom(key);
          else if (datePickerTarget === "filterTo") setDraftDateTo(key);
          else {
            setFormDateKey(key);
            if (hh !== undefined) setFormHour(hh);
            if (mm !== undefined) setFormMinute(mm);
          }
          setDatePickerTarget(null);
        }}
      />

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="Delete Transaction"
        description={`Delete "${deleteTarget?.merchant || "this transaction"}"? This cannot be undone.`}
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmModal
        visible={bulkDeleteOpen}
        title="Delete Selected Transactions"
        description={`Delete ${selectedIds.length} selected transaction${selectedIds.length === 1 ? "" : "s"}? This cannot be undone.`}
        loading={deleting}
        onConfirm={() => void handleConfirmBulkDelete()}
        onCancel={() => setBulkDeleteOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  loaderWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 60 },
  listContent: { paddingBottom: 120 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  searchBox: { flex: 1, height: 42, borderRadius: 21, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 8 },
  searchInput: { flex: 1, fontFamily: "Inter", fontSize: 13, paddingVertical: 0 },
  iconChip: { height: 42, minWidth: 42, paddingHorizontal: 12, borderRadius: 21, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 },
  chipCount: { fontFamily: "Inter", fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  chipsScroll: { gap: 6, alignItems: "center", paddingRight: 12 },
  activeChip: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999 },
  activeChipText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600", flexShrink: 0 },
  quickRow: { flexDirection: "row", gap: 6 },
  quickPill: { flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  quickPillText: { fontFamily: "Inter", fontSize: 12, fontWeight: "600" },
  selectBar: { padding: 12, borderRadius: 18, gap: 10 },
  selectBarTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 },
  selectCount: { fontFamily: "Inter", fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] },
  selectActionBtn: { flex: 1, height: 40, borderRadius: 20, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  selectActionText: { fontFamily: "Inter", fontSize: 12, fontWeight: "700" },
  errorCard: { padding: 12, borderRadius: 14 },
  groupHeader: { fontFamily: "Inter", fontSize: 12, fontWeight: "600", paddingHorizontal: 4, paddingTop: 14, paddingBottom: 8 },
  groupCard: { overflow: "hidden" },
  txRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  txIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  checkbox: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  txTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  txMerchant: { fontFamily: "Inter", fontSize: 13, fontWeight: "600", flexShrink: 1 },
  clubBadge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: 999 },
  clubBadgeText: { fontFamily: "Inter", fontSize: 10, fontWeight: "700" },
  txMetaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: 3 },
  txMeta: { fontFamily: "Inter", fontSize: 11 },
  tagPill: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, maxWidth: 140 },
  tagPillText: { fontFamily: "Inter", fontSize: 10, fontWeight: "600" },
  txAmount: { fontFamily: "Inter", fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] },
  footerLoader: { paddingVertical: 16, alignItems: "center" },
  formGap: { gap: 12 },
  fieldLabel: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  smallHint: { fontFamily: "Inter", fontSize: 10, marginBottom: 2 },
  textInput: { height: 46, borderRadius: 16, paddingHorizontal: 14, fontFamily: "Inter", fontSize: 13 },
  amountInput: { fontSize: 16, fontWeight: "600", fontVariant: ["tabular-nums"] },
  notesInput: { height: 74, paddingTop: 12, textAlignVertical: "top" },
  inputBox: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10 },
  twoCol: { flexDirection: "row", gap: 10 },
  pillWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  selectPill: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  selectPillText: { fontFamily: "Inter", fontSize: 11, fontWeight: "600" },
  primaryCta: { height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  primaryCtaText: { fontFamily: "Inter", fontSize: 13, fontWeight: "700" },
  secondaryBtn: { flex: 1, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" },
  secondaryBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  deleteBtn: { height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  deleteBtnText: { fontFamily: "Inter", fontSize: 13, fontWeight: "600" },
  clubSection: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 8 },
  originalsBox: { borderRadius: 16, overflow: "hidden" },
  originalRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 10 },
  sepBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
});
