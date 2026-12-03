"use client";

import toast, { Toaster } from "react-hot-toast";

/** Toasts in the app's own palette (tokens), top-right just under the sticky header, clear of the primary actions. */
export function ToastProvider() {
  return (
    <Toaster
      position="top-right"
      gutter={8}
      containerStyle={{ top: 76 }}
      toastOptions={{
        duration: 4000,
        className: "!rounded-control !border-stroke !border-line/70 !bg-surface !text-ink !shadow-pop !text-sm !px-4 !py-3",
        success: { duration: 3000, iconTheme: { primary: "rgb(var(--ok))", secondary: "rgb(var(--surface))" } },
        error: { duration: 6000, iconTheme: { primary: "rgb(var(--err))", secondary: "rgb(var(--surface))" } },
        loading: { iconTheme: { primary: "rgb(var(--flow))", secondary: "rgb(var(--surface))" } },
      }}
    />
  );
}

export const showSuccess = (message: string) => toast.success(message);
export const showError = (message: string) => toast.error(message);
export const showLoading = (message: string) => toast.loading(message);
export const showInfo = (message: string) => toast(message);
export { toast };
