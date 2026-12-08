// Лог с метками времени. На сервере его собирает systemd: journalctl -u tg-max-bot.

const stamp = () => new Date().toISOString();

export const log = {
  info: (...args) => console.log(stamp(), ...args),
  warn: (...args) => console.warn(stamp(), "WARN", ...args),
  error: (...args) => console.error(stamp(), "ERROR", ...args),
};
