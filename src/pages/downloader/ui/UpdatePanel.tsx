import type { Desktop } from "../model/useDesktop";
import { Icon } from "./Icon";

export function UpdatePanel({ d }: { d: Desktop }) {
  const { t, updates: u } = d;
  const { beta, offer, progress, failure } = u;
  const phase = {
    prepare: t("Проверяем подпись выпуска…", "Verifying release signature…"),
    download: t("Скачиваем обновление…", "Downloading update…"),
    verify: t("Проверяем пакет…", "Checking package…"),
    save: t("Сохраняем очередь…", "Saving queue…"),
    install: t("Устанавливаем обновление…", "Installing update…"),
  };
  const errors: Record<string, string> = {
    signature: t(
      "Подпись выпуска не подтверждена. Установка отменена.",
      "Invalid signature. Installation cancelled.",
    ),
    checksum: t(
      "Файл повреждён. Установка отменена.",
      "File checksum mismatch. Installation cancelled.",
    ),
    network: t(
      "Не удалось скачать обновление с GitHub. Проверьте соединение.",
      "GitHub download failed. Check your connection.",
    ),
    package: t(
      "Для этой системы нет подходящего пакета.",
      "No compatible package for this platform.",
    ),
    session: t(
      "Не удалось сохранить очередь. Обновление отменено.",
      "Could not save your queue. Update cancelled.",
    ),
    disk: t("Не удалось записать пакет на диск.", "Could not save the update to disk."),
    permission: t(
      "Для установки на Ubuntu требуется pkexec и разрешение администратора.",
      "Ubuntu requires pkexec and administrator approval.",
    ),
    launch: t(
      "Установлено. Запустите новую версию из меню приложений.",
      "Installed. Open the new version from the applications menu.",
    ),
  };
  return (
    <>
      <strong>Voodoo Loader {u.version}</strong>
      <button
        className="beta-option"
        role="switch"
        aria-checked={beta}
        disabled={!!progress}
        onClick={u.toggle}
      >
        {t("Получать бета-версии", "Get beta releases")}
        <span />
      </button>
      <small>
        {beta
          ? t("Стабильные и тестовые версии.", "Stable and beta builds.")
          : t("Только стабильные версии.", "Stable releases only.")}
      </small>
      {progress ? (
        <div role="status" className="updateProgress">
          <b>
            {phase[progress.phase]}{" "}
            {progress.phase === "download" && progress.percent > 0 ? progress.percent + "%" : ""}
          </b>
          <progress
            max={100}
            value={progress.phase === "download" && progress.percent ? progress.percent : undefined}
          />
        </div>
      ) : (
        <>
          {u.error ? (
            <p role="alert">
              {t(
                "Не удалось проверить обновления на GitHub.",
                "Could not check for updates on GitHub.",
              )}
            </p>
          ) : !offer ? (
            <p role="status">{t("Проверяем GitHub…", "Checking GitHub…")}</p>
          ) : offer.newer ? (
            <>
              <strong>
                {t("Доступна версия ", "Available: ")}
                {offer.tag}
              </strong>
              {offer.signed ? (
                <>
                  <small>
                    {offer.beta !== u.version.includes("-beta.")
                      ? t(
                          "Другой канал устанавливается отдельно, со своей очередью и настройками.",
                          "The other channel installs separately with its own queue and settings.",
                        )
                      : t(
                          "Приложение сохранит очередь и перезапустится. Загрузки можно будет продолжить.",
                          "Your queue will be saved. Resume downloads after restart.",
                        )}
                  </small>
                  {failure && (
                    <p role="alert">
                      {errors[failure] ??
                        t(
                          "Обновление не установлено. Попробуйте ещё раз.",
                          "Update was not installed. Please retry.",
                        )}
                    </p>
                  )}
                  <button className="primary" onClick={() => void u.install()}>
                    <Icon name="down" />
                    {t("Обновить", "Update")}
                  </button>
                </>
              ) : (
                <p role="alert">
                  {t(
                    "Нет подписанного установщика. Автообновление недоступно.",
                    "No signed installer available for this release.",
                  )}
                </p>
              )}
            </>
          ) : (
            <p>
              {offer.returnToStable
                ? t(
                    "Стабильная версия старше вашей беты. Дождитесь следующего выпуска.",
                    "The latest stable build is older than your beta. Wait for a newer release.",
                  )
                : t("Обновлений нет", "Up to date")}
            </p>
          )}
          <button className="secondary" disabled={!offer && !u.error} onClick={u.retry}>
            {t("Проверить ещё раз", "Check again")}
          </button>
        </>
      )}
    </>
  );
}
