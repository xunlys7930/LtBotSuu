// 本机时间。只约束每日后台任务，不限制用户主动聊天和管理操作。
export function dailyWindow(now: number) {
  const date = new Date(now);
  const minute = date.getHours() * 60 + date.getMinutes();
  const open = minute >= 9 * 60 && minute < 17 * 60 + 30;
  return { open, diary: open && minute >= 17 * 60 };
}
