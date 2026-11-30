"use client";

import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

export default function BackupButton({ placement = "hidden" } = {}) {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastBackup, setLastBackup] = useState(null);
  const [message, setMessage] = useState("");

  async function getSession() {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session) throw new Error("سجّل الدخول أولاً.");
    return data.session;
  }

  useEffect(() => {
    let mounted = true;

    async function loadBackupStatus() {
      try {
        const { data } = await supabase.auth.getSession();
        if (!data.session) return;

        const response = await fetch("/api/daily-backup", {
          method: "GET",
          headers: {
            Authorization: `Bearer ${data.session.access_token}`,
          },
          cache: "no-store",
        });

        if (!response.ok) return;

        const result = await response.json();
        if (mounted && result.authorized) {
          setVisible(true);
          setLastBackup(result.last_backup || null);
        }
      } catch (error) {
        console.error("Backup status error:", error);
      }
    }

    loadBackupStatus();

    return () => {
      mounted = false;
    };
  }, []);

  async function createBackup() {
    if (busy) return;

    try {
      setBusy(true);
      setMessage("");

      const session = await getSession();
      const response = await fetch("/api/daily-backup", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        cache: "no-store",
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || "تعذر إنشاء النسخة الاحتياطية.");
      }

      setLastBackup({
        name: result.backup_file.split("/").pop(),
        created_at: result.created_at,
      });
      setMessage("تم إنشاء النسخة الاحتياطية بنجاح.");
    } catch (error) {
      setMessage(error.message || "حدث خطأ أثناء النسخ الاحتياطي.");
    } finally {
      setBusy(false);
    }
  }

  if (!visible || placement !== "header") return null;

  const isHeader = placement === "header";

  return (
    <aside
      dir="rtl"
      style={{
        position: isHeader ? "relative" : "fixed",
        zIndex: 1000,
        left: isHeader ? undefined : 14,
        bottom: isHeader ? undefined : 14,
        width: isHeader ? "min(205px, 100%)" : "min(330px, calc(100vw - 28px))",
        maxWidth: isHeader ? "100%" : undefined,
        flex: isHeader ? "0 1 205px" : undefined,
        padding: isHeader ? 9 : 14,
        border: "1px solid #b99a68",
        borderRadius: isHeader ? 11 : 14,
        background: "#352638",
        color: "#fff",
        boxShadow: "0 8px 28px rgba(0,0,0,.25)",
        fontFamily: "Arial",
      }}
    >
      <div style={{ color: "#e6c58c", fontWeight: "bold", marginBottom: isHeader ? 4 : 8, fontSize: isHeader ? 12 : undefined, lineHeight: 1.3 }}>
        النسخ الاحتياطي للصالون
      </div>
      <button
        type="button"
        className={isHeader ? "backup-compact-button" : undefined}
        onClick={createBackup}
        disabled={busy}
        style={{
          width: "100%",
          border: 0,
          borderRadius: 9,
          padding: isHeader ? "7px 9px" : "11px 12px",
          background: busy ? "#887b83" : "#a77b42",
          color: "#fff",
          fontWeight: "bold",
          fontSize: isHeader ? 12 : 14,
          cursor: busy ? "wait" : "pointer",
        }}
      >
        {busy ? (isHeader ? "جاري النسخ..." : "جاري إنشاء النسخة...") : (isHeader ? "نسخة احتياطية" : "إنشاء نسخة احتياطية الآن")}
      </button>
      <div style={{ color: "#e0d2dc", fontSize: isHeader ? 10 : 12, marginTop: isHeader ? 4 : 9, lineHeight: 1.4 }}>
        {lastBackup?.created_at
          ? `آخر نسخة: ${new Date(lastBackup.created_at).toLocaleString("ar-EG")}`
          : "لم يتم إنشاء نسخة احتياطية بعد."}
      </div>
      {message && (
        <div
          role="status"
          style={{
            color: message.includes("بنجاح") ? "#a8e6b8" : "#ffd0d0",
            fontSize: isHeader ? 10 : 12,
            marginTop: 5,
            lineHeight: 1.6,
          }}
        >
          {message}
        </div>
      )}
    </aside>
  );
}

