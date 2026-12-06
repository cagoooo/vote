import { useState, useEffect, useRef } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { Button } from "@/components/ui/button";
import { RefreshCw, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useLocation } from "wouter";

export const getAppVersion = () =>
    typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";

/**
 * Service Worker 更新提示
 *
 * 偵測到新版部署時，顯示底部置中的浮動 banner，
 * 使用者點「立即更新」會：
 *   1. 先註冊 controllerchange listener（要在 SKIP_WAITING 之前，避免 race）
 *   2. 對 waiting SW 送 SKIP_WAITING + 監聽其 statechange === "activated"
 *   3. 任一觸發就 reload
 *   4. Fallback：5 秒沒接管也強制 reload（手機 SKIP_WAITING 常 >1.5s）
 *
 * 抑制期（核心防止「按完更新又跳」）：
 *   按下更新時在 sessionStorage 寫旗標，reload 後 mount 偵測到旗標
 *   就 30 秒內不顯示提示，給新 SW 充裕時間完全 settle
 */
const SUPPRESS_KEY = "sw_just_updated_at";
const SUPPRESS_MS = 30_000;

export function SwUpdatePrompt() {
    const [dismissed, setDismissed] = useState(false);
    const [updating, setUpdating] = useState(false);
    // mount 時讀 sessionStorage：剛剛按過更新且 reload 完，30 秒內抑制提示
    const [suppressed, setSuppressed] = useState<boolean>(() => {
        if (typeof sessionStorage === "undefined") return false;
        const ts = Number(sessionStorage.getItem(SUPPRESS_KEY));
        if (!ts) return false;
        const elapsed = Date.now() - ts;
        if (elapsed > SUPPRESS_MS) {
            sessionStorage.removeItem(SUPPRESS_KEY);
            return false;
        }
        return true;
    });
    const reloadedRef = useRef(false);
    const {
        needRefresh: [needRefresh],
    } = useRegisterSW({
        onRegistered(reg) {
            if (!reg) return;
            // 每 60 分鐘主動 check 一次新版（預設只在頁面 load 時 check）
            setInterval(() => {
                reg.update().catch(() => {});
            }, 60 * 60 * 1000);
        },
        onRegisterError(err) {
            console.warn("[PWA] SW register failed", err);
        },
    });

    // 抑制期過了自動解除（讓使用者真的有新版時還能看到提示）
    useEffect(() => {
        if (!suppressed) return;
        const ts = Number(sessionStorage.getItem(SUPPRESS_KEY)) || 0;
        const remain = Math.max(0, SUPPRESS_MS - (Date.now() - ts));
        const t = window.setTimeout(() => {
            sessionStorage.removeItem(SUPPRESS_KEY);
            setSuppressed(false);
        }, remain);
        return () => window.clearTimeout(t);
    }, [suppressed]);

    useEffect(() => {
        if (needRefresh) {
            setDismissed(false);
            setUpdating(false);
            reloadedRef.current = false;
        }
    }, [needRefresh]);

    const doReload = () => {
        if (reloadedRef.current) return;
        reloadedRef.current = true;
        // 寫旗標再 reload，重整後 mount 期間會抑制提示
        try {
            sessionStorage.setItem(SUPPRESS_KEY, String(Date.now()));
        } catch { /* sessionStorage 可能被 disable */ }
        window.location.reload();
    };

    const handleUpdate = async () => {
        if (updating) return;
        setUpdating(true);

        try {
            if ("serviceWorker" in navigator) {
                // 1) 監聽要在 postMessage 之前註冊好，避免 SKIP_WAITING 處理超快錯過事件
                navigator.serviceWorker.addEventListener("controllerchange", doReload, { once: true });

                const reg = await navigator.serviceWorker.getRegistration();
                if (reg?.waiting) {
                    // 2) 雙保險：監聽 waiting SW 的 state 變 activated 也觸發 reload
                    const waiting = reg.waiting;
                    const onState = () => {
                        if (waiting.state === "activated") doReload();
                    };
                    waiting.addEventListener("statechange", onState);
                    waiting.postMessage({ type: "SKIP_WAITING" });
                }
            }
        } catch (err) {
            console.warn("[PWA] skipWaiting failed", err);
        }

        // 3) Fallback：5 秒（手機 SKIP_WAITING 處理常 >1.5s）
        window.setTimeout(doReload, 5000);
    };

    if (!needRefresh || dismissed || suppressed) return null;

    return (
        <AnimatePresence>
            <div className="fixed inset-x-0 bottom-0 z-[10000] flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pointer-events-none">
            <motion.div
                initial={{ y: 100, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 100, opacity: 0 }}
                transition={{ type: "spring", damping: 20, stiffness: 200 }}
                role="status"
                aria-live="polite"
                className="w-full max-w-md pointer-events-auto"
            >
                <div className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-2xl shadow-2xl p-4">
                    <div className="flex items-start gap-3">
                        <div className="flex-shrink-0 w-10 h-10 rounded-full bg-white/20 flex items-center justify-center" aria-hidden="true">
                            <RefreshCw className={`w-5 h-5 ${updating ? "animate-spin" : ""}`} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="font-bold text-base">有新版可用</p>
                            <p className="text-sm text-blue-100 leading-snug">{updating ? "更新中，即將重新整理…" : "更新後即可使用最新功能。"}</p>
                        </div>
                        <button
                            onClick={() => setDismissed(true)}
                            disabled={updating}
                            className="-mt-2 -mr-2 grid h-11 w-11 place-items-center rounded-full text-white/80 hover:bg-white/15 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:opacity-50"
                            aria-label="稍後再說"
                            type="button"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                    <div className="mt-3 flex justify-end">
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={handleUpdate}
                        disabled={updating}
                        className="h-11 w-full sm:w-auto sm:min-w-32 bg-white text-blue-700 hover:bg-blue-50 disabled:opacity-70 font-bold"
                    >
                        {updating ? "更新中…" : "立即更新"}
                    </Button>
                    </div>
                </div>
            </motion.div>
            </div>
        </AnimatePresence>
    );
}

/**
 * 版本號小徽章 — 左下角，灰色低調，debug 用
 */
export function VersionBadge() {
    const version = getAppVersion();
    const [location] = useLocation();
    // 投影模式要乾淨的大畫面；手機上會壓到內容，改顯示在頁尾
    if (location.startsWith("/present/")) return null;
    return (
        <div
            className="no-print hidden sm:block fixed bottom-2 left-2 z-[100] text-xs text-gray-400 hover:text-gray-600 font-mono select-none pointer-events-none"
            title={`版本：${version}`}
        >
            v{version}
        </div>
    );
}
