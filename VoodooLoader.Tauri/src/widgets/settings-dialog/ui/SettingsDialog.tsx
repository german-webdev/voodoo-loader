import type { SettingsState } from "../../../entities/queue/model/types";
import { Button } from "../../../shared/ui/button/Button";

import { Input } from "../../../shared/ui/input/Input";
import { Select } from "../../../shared/ui/select/Select";

import { Title } from "../../../shared/ui/title/Title";
import styles from "./SettingsDialog.module.css";

interface SettingsDialogProps {
  dialogSettings: SettingsState | null;
  onClose: () => void;
  onApply: () => void;
  onUpdateDraft: (patch: Partial<SettingsState>) => void;
  onBrowseCustomAria2Path: () => Promise<void>;
  onApplyPreset: (settings: SettingsState, preset: string) => Partial<SettingsState>;
  onClampNonNegative: (value: number, fallback: number) => number;
}

export function SettingsDialog({
  dialogSettings,
  onClose,
  onApply,
  onUpdateDraft,
  onApplyPreset,
  onClampNonNegative,
}: SettingsDialogProps) {
  if (!dialogSettings) return null;

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <section className={styles.modal} onClick={(event) => event.stopPropagation()}>
        <div className={styles.modalHead}>
          <Title as="h2" typography="section">
            Settings
          </Title>
          <Button type="button" variant="ghost" className={styles.modalClose} onClick={onClose}>
            x
          </Button>
        </div>

        <div className={styles.modalBody}>
          <fieldset className={styles.settingsGroup}>
            <legend>Speed presets / aria2</legend>
            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label>Preset</label>
                <Select
                  className={styles.controlInput}
                  value={dialogSettings.speedPreset}
                  onChange={(event) =>
                    onUpdateDraft(onApplyPreset(dialogSettings, event.currentTarget.value))
                  }
                >
                  <option>Safe</option>
                  <option>Balanced</option>
                  <option>Fast</option>
                  <option>Aggressive</option>
                  <option>Very large files</option>
                  <option>Manual</option>
                </Select>
              </div>

              <div className={styles.field}>
                <label>Connections per server (max 16)</label>
                <Input
                  type="number"
                  min={1}
                  className={styles.controlInput}
                  value={dialogSettings.connections}
                  onChange={(event) =>
                    onUpdateDraft({
                      connections: onClampNonNegative(Number(event.currentTarget.value), 16),
                    })
                  }
                />
              </div>
            </div>

            <div className={styles.twoCol}>
              <div className={styles.field}>
                <label>Splits (-s)</label>
                <Input
                  type="number"
                  min={1}
                  className={styles.controlInput}
                  value={dialogSettings.splits}
                  onChange={(event) =>
                    onUpdateDraft({
                      splits: onClampNonNegative(Number(event.currentTarget.value), 16),
                    })
                  }
                />
              </div>

              <div className={styles.field}>
                <label>Chunk size (-k)</label>
                <Input
                  type="text"
                  className={styles.controlInput}
                  value={dialogSettings.chunkSize}
                  onChange={(event) => onUpdateDraft({ chunkSize: event.currentTarget.value })}
                />
              </div>
            </div>

            <div className={styles.field}>
              <small className={styles.fieldNote}>
                Partial downloads resume automatically using their .aria2 control files.
              </small>
            </div>

            <div className={styles.field}>
              <label>User-Agent</label>
              <Input
                type="text"
                className={styles.controlInput}
                value={dialogSettings.userAgent}
                onChange={(event) => onUpdateDraft({ userAgent: event.currentTarget.value })}
              />
            </div>
          </fieldset>

          <fieldset className={styles.settingsGroup}>
            <legend>Queue</legend>
            <div className={styles.field}>
              <label>Max simultaneous downloads (0 = unlimited)</label>
              <Input
                type="number"
                min={0}
                className={styles.controlInput}
                value={dialogSettings.maxSimultaneousDownloads}
                onChange={(event) =>
                  onUpdateDraft({
                    maxSimultaneousDownloads: onClampNonNegative(
                      Number(event.currentTarget.value),
                      0,
                    ),
                  })
                }
              />
            </div>
          </fieldset>

          <fieldset className={styles.settingsGroup}>
            <legend>Network</legend>
            <div className={styles.field}>
              <label>Max connections per server (1–16, 0 = preset)</label>
              <Input
                type="number"
                min={0}
                className={styles.controlInput}
                value={dialogSettings.maxConnectionsPerServer}
                onChange={(event) =>
                  onUpdateDraft({
                    maxConnectionsPerServer: onClampNonNegative(
                      Number(event.currentTarget.value),
                      0,
                    ),
                  })
                }
              />
            </div>
          </fieldset>
        </div>

        <div className={styles.modalActions}>
          <Button type="button" variant="primary" onClick={onApply}>
            OK
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </section>
    </div>
  );
}
