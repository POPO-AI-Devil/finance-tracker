export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    process.env.NODE_ENV !== "test" &&
    !process.env.VITEST
  ) {
    const [{ startAutoBackupScheduler }, { startNotificationScheduler }] =
      await Promise.all([
        import("@/lib/backup"),
        import("@/lib/notify"),
      ]);
    startAutoBackupScheduler();
    startNotificationScheduler();
  }
}
