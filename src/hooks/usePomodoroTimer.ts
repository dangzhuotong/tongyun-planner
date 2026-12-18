import { useEffect, useRef } from "react";
import type { usePomodoro } from "./usePomodoro";
import type { useTranslation } from "../i18n/LanguageContext";
import { audioEngine } from "../utils/audioEngine";
import { createId } from "../utils/id";
import { claimPomodoroCompletion } from "../utils/pomodoroLock";
import {
  announceMicroBreak,
  notifyPomodoro,
  nextThresholdAfterMicroBreak,
  resolveMicroBreakSchedule,
  resolveMicroBreakGaps,
  shouldFireMicroBreak,
  pickMicroBreakDurationSec,
  getRandomMicroBreakTheme,
  type MicroBreakContent,
} from "../utils/microBreak";
import { shouldResumeNoiseAfterMicroBreak } from "../utils/noisePolicy";
import { notifyMicroBreak } from "../utils/appNotice";

export interface MicroBreakSession {
  skip: () => void;
  theme?: MicroBreakContent;
  durationSec?: number;
}

interface UsePomodoroTimerOptions {
  pomodoroHook: ReturnType<typeof usePomodoro>;
  locale: string;
  windowLabel: string;
  t: ReturnType<typeof useTranslation>["t"];
  onCelebration: (msg: string, task?: { id: string; title: string }) => void;
  onToast?: (text: string) => void;
  onMicroBreak?: (session: MicroBreakSession | null) => void;
}

export function usePomodoroTimer({
  pomodoroHook,
  locale,
  windowLabel,
  t,
  onCelebration,
  onToast,
  onMicroBreak,
}: UsePomodoroTimerOptions) {
  // 音源和回调可以在计时中途改变，更新它们时无需重新启动时钟。
  const current = { pomodoroHook, locale, windowLabel, t, onCelebration, onToast, onMicroBreak };
  const latest = useRef(current);
  useEffect(() => {
    latest.current = current;
  });

  const {
    pomodoroIsActive: active,
    pomodoroEndTime: endTime,
    pomodoroIsBreak: isBreak,
  } = pomodoroHook;
  const nextRandomBreakRef = useRef<number | null>(null);
  const scheduledEndTimeRef = useRef<number | null>(null);
  const prevRandomBreakEnabledRef = useRef(pomodoroHook.randomBreakEnabled);
  useEffect(() => {
    if (!active || !endTime) {
      nextRandomBreakRef.current = null;
      scheduledEndTimeRef.current = null;
      return;
    }
    const enabledJustTurnedOn =
      pomodoroHook.randomBreakEnabled && !prevRandomBreakEnabledRef.current;
    prevRandomBreakEnabledRef.current = pomodoroHook.randomBreakEnabled;
    const gaps = resolveMicroBreakGaps(
      pomodoroHook.microBreakGapMinSec,
      pomodoroHook.microBreakGapMaxSec,
    );
    const remainingAtStart = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
    const planned = resolveMicroBreakSchedule({
      enabled: pomodoroHook.randomBreakEnabled,
      isFocus: !isBreak,
      remainingSec: remainingAtStart,
      endTime,
      // 只有同一轮才能沿用剩余秒数阈值，切换任务或调整时长要重新排期。
      previous: scheduledEndTimeRef.current === endTime ? nextRandomBreakRef.current : null,
      suppressedForEndTime: scheduledEndTimeRef.current,
      enabledJustTurnedOn,
      minGapSec: gaps.minSec,
      maxGapSec: gaps.maxSec,
      tailSec: 10,
    });
    nextRandomBreakRef.current = planned.next;
    scheduledEndTimeRef.current = endTime;
  }, [
    active,
    endTime,
    isBreak,
    pomodoroHook.randomBreakEnabled,
    pomodoroHook.microBreakGapMinSec,
    pomodoroHook.microBreakGapMaxSec,
  ]);

  useEffect(() => {
    if (!active || !endTime) return;
    let cancelled = false;
    let onBreak = false;
    let timer: ReturnType<typeof setTimeout>;

    const tick = () => {
      const remainingMs = Math.max(0, endTime - Date.now());
      const diff = Math.ceil(remainingMs / 1000);
      const { pomodoroHook: ps, windowLabel } = latest.current;
      ps.setPomodoroTimeLeft(diff);
      // 恢复、跳过及跨窗口同步可能落在任意毫秒。按剩余时间对齐下一次秒数变化。
      if (diff > 0) timer = setTimeout(tick, remainingMs - (diff - 1) * 1000);

      if (
        windowLabel === "main" &&
        ps.randomBreakEnabled &&
        !isBreak &&
        shouldFireMicroBreak(diff, nextRandomBreakRef.current, onBreak)
      ) {
        onBreak = true;

        // 随机抽选本次微休息主题（喝水、眺望、拉伸、深呼吸、闭目）
        const theme = getRandomMicroBreakTheme();

        // 每次休息时长也在用户设定范围内随机，不再写死 5 秒
        const durationSec = pickMicroBreakDurationSec(
          ps.microBreakDurationMinSec,
          ps.microBreakDurationMaxSec,
        );
        const durationMs = durationSec * 1000;

        const currentGaps = resolveMicroBreakGaps(ps.microBreakGapMinSec, ps.microBreakGapMaxSec);
        const nextThreshold = nextThresholdAfterMicroBreak(
          diff,
          Math.random,
          currentGaps.minSec,
          currentGaps.maxSec,
          10,
        );
        nextRandomBreakRef.current = nextThreshold;

        void (async () => {
          // 后台只发系统通知：不抢焦点、不打断白噪音，计时照常继续
          const body = `${theme.actionText} · 休息 ${durationSec} 秒 · ${theme.tip}`;
          const notified = await notifyMicroBreak(theme.title, body);
          // 异步通知返回时，原会话可能已暂停、到期或切换到另一任务。
          if (cancelled || !onBreak || Date.now() >= endTime) return;
          if (!latest.current.pomodoroHook.randomBreakEnabled) {
            onBreak = false;
            return;
          }
          void audioEngine.playMicroBreakSound();
          if (notified) {
            onBreak = false;
            return;
          }

          clearTimeout(timer);
          const { pomodoroHook: paused, onMicroBreak, onToast } = latest.current;
          const breakStartTime = Date.now();
          const timeLeft = Math.ceil((endTime - breakStartTime) / 1000);
          paused.setPomodoroTimeLeft(timeLeft);
          paused.syncPomodoro(
            false,
            timeLeft,
            false,
            paused.focusDuration,
            paused.breakDuration,
            paused.pomodoroSessionCount,
            paused.pomodoroTaskId,
            paused.pomodoroTaskTitle,
            { remoteOnly: true },
          );
          const wasPlayingNoise = paused.isPlayingNoise || paused.isPlayingExternalNoise;
          if (wasPlayingNoise) paused.stopNoise("auto");
          announceMicroBreak({ title: theme.title, body }, { onToast });

          const finishMicroBreak = (skipped: boolean = false) => {
            if (cancelled || !onBreak) return;
            onBreak = false;
            clearTimeout(timer);
            onMicroBreak?.(null);
            if (!skipped) void audioEngine.playMicroBreakEndSound();

            const elapsed = Math.min(durationMs, Math.max(0, Date.now() - breakStartTime));
            const resumeEnd = endTime + (skipped ? elapsed : durationMs);
            // 休眠唤醒时可能已经到点，此时直接结算，避免短暂拉起外部播放器。
            if (resumeEnd <= Date.now()) {
              tick();
              return;
            }

            const resumed = latest.current.pomodoroHook;
            const disabled = paused.autoNoiseEnabled && !resumed.autoNoiseEnabled;
            if (
              !disabled &&
              !resumed.isPlayingNoise &&
              !resumed.isPlayingExternalNoise &&
              shouldResumeNoiseAfterMicroBreak({
                wasPlayingNoise,
                autoNoiseEnabled: resumed.autoNoiseEnabled,
                manuallyStopped: resumed.isNoiseManuallyStopped(),
              })
            ) {
              if (resumed.noiseSource === "external") {
                resumed.startExternalNoise();
              } else {
                resumed.startNoise(resumed.selectedNoiseType, resumed.noiseVolume);
              }
            }

            // 补回微休息时间仍属同一轮，保留下一次休息的阈值。
            scheduledEndTimeRef.current = resumeEnd;
            resumed.syncPomodoro(
              true,
              Math.max(0, Math.ceil((resumeEnd - Date.now()) / 1000)),
              false,
              resumed.focusDuration,
              resumed.breakDuration,
              resumed.pomodoroSessionCount,
              resumed.pomodoroTaskId,
              resumed.pomodoroTaskTitle,
              { endTime: resumeEnd },
            );
            if (resumeEnd === endTime) tick();
          };

          // 唤起沉浸式微休息全屏浮层并传入随机主题与本次时长
          timer = setTimeout(() => finishMicroBreak(false), durationMs);
          onMicroBreak?.({
            skip: () => finishMicroBreak(true),
            theme,
            durationSec,
          });
        })();
      }

      if (diff === 0) {
        nextRandomBreakRef.current = null;
        onBreak = false;
        if (!claimPomodoroCompletion(endTime, isBreak)) return;

        const { locale, onCelebration, t } = latest.current;
        ps.playCompletionSound();
        if (ps.isPlayingNoise || ps.isPlayingExternalNoise || ps.autoNoiseEnabled) {
          ps.stopNoise("auto");
        }
        ps.setPomodoroIsBreak(!isBreak);
        ps.setPomodoroIsActive(false);
        const nextSession = ps.pomodoroSessionCount + (isBreak ? 0 : 1);
        const nextTime = (isBreak ? ps.focusDuration : ps.breakDuration) * 60;
        ps.setPomodoroTimeLeft(nextTime);
        // 避免延时回写旧结算，把用户刚启动的下一轮暂停。
        ps.syncPomodoro(
          false,
          nextTime,
          !isBreak,
          ps.focusDuration,
          ps.breakDuration,
          nextSession,
          null,
          null,
        );

        const { focusTime, focusTimeBody, pomodoroTime, pomodoroTimeBody } = t.notification;
        void notifyPomodoro({
          title: isBreak ? focusTime : pomodoroTime,
          body: isBreak ? focusTimeBody : pomodoroTimeBody,
        });

        if (!isBreak) {
          ps.setPomodoroSessionCount(nextSession);
          const newLog = {
            id: createId("pomodoro-log"),
            timestamp: Date.now(),
            duration: ps.focusDuration * 60,
            taskId: ps.pomodoroTaskId || undefined,
            taskTitle: ps.pomodoroTaskTitle || undefined,
          };
          ps.addPomodoroLog(newLog);

          const celebrationTask =
            ps.pomodoroTaskId && ps.pomodoroTaskTitle
              ? { id: ps.pomodoroTaskId, title: ps.pomodoroTaskTitle }
              : undefined;

          onCelebration(
            locale === "en" ? "Focus session done! Keep going 💪" : "专注一关完成！继续加油 💪",
            celebrationTask,
          );

          ps.setPomodoroTaskId(null);
          ps.setPomodoroTaskTitle(null);
        }
      }
    };

    tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (onBreak) latest.current.onMicroBreak?.(null);
    };
  }, [active, endTime, isBreak]);
}
