"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SimulationScene } from "./components/SimulationScene";
import {
  FALLBACK_API_SCENARIO,
  fetchDefaultScenario,
  simulateScenario,
  simulationApiUrl,
  toSceneConfig,
  toSceneResult,
  type ApiDrone,
  type ApiScenario,
  type ApiSimulationResponse,
  type ApiSmokeBomb,
} from "./lib/api";

type ConnectionState = "connecting" | "ready" | "error";

interface NumericFieldProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
}

function NumericField({
  label,
  value,
  onChange,
  unit,
  min,
  max,
  step = 0.1,
}: NumericFieldProps) {
  return (
    <div className="field">
      <label>{label}</label>
      <div className="input-wrap">
        <input
          className={unit ? "input-with-unit" : undefined}
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isFinite(next)) onChange(next);
          }}
        />
        {unit ? <span className="unit">{unit}</span> : null}
      </div>
    </div>
  );
}

function formatNumber(value: number | undefined, digits = 2) {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(digits)
    : "--";
}

function copyScenario(scenario: ApiScenario): ApiScenario {
  return structuredClone(scenario);
}

export default function Home() {
  const [scenario, setScenario] = useState<ApiScenario>(() =>
    copyScenario(FALLBACK_API_SCENARIO),
  );
  const [baselineScenario, setBaselineScenario] = useState<ApiScenario>(() =>
    copyScenario(FALLBACK_API_SCENARIO),
  );
  const [response, setResponse] = useState<ApiSimulationResponse | null>(null);
  const [selectedMissileId, setSelectedMissileId] = useState("M1");
  const [selectedDroneId, setSelectedDroneId] = useState("FY1");
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [running, setRunning] = useState(false);
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("connecting");
  const [error, setError] = useState<string | null>(null);
  const animationTimeRef = useRef(0);

  const sceneConfig = useMemo(() => toSceneConfig(scenario), [scenario]);
  const sceneResult = useMemo(
    () => (response ? toSceneResult(response) : null),
    [response],
  );
  const selectedDrone =
    scenario.drones.find((drone) => drone.id === selectedDroneId) ??
    scenario.drones[0];
  const selectedBombs = scenario.smoke_bombs.filter(
    (bomb) => bomb.drone_id === selectedDrone?.id,
  );
  const selectedResult = response?.occlusion_by_missile[selectedMissileId];
  const selectedIntervals = selectedResult?.intervals ?? [];

  const currentFrame = useMemo(() => {
    if (!response?.frames.length) return undefined;
    let low = 0;
    let high = response.frames.length - 1;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (response.frames[middle].time < currentTime) low = middle + 1;
      else high = middle;
    }
    const right = response.frames[low];
    const left = response.frames[Math.max(0, low - 1)];
    return Math.abs(left.time - currentTime) <= Math.abs(right.time - currentTime)
      ? left
      : right;
  }, [currentTime, response]);
  const currentOcclusion = currentFrame?.occlusions.find(
    (item) => item.missile_id === selectedMissileId,
  );
  const blockedNow = selectedIntervals.some(
    (interval) => currentTime >= interval.start && currentTime <= interval.end,
  );

  const run = useCallback(async (input: ApiScenario) => {
    setRunning(true);
    setError(null);
    try {
      const nextResponse = await simulateScenario(input);
      setResponse(nextResponse);
      setConnectionState("ready");
      setCurrentTime(0);
      setPlaying(false);
    } catch (requestError) {
      setConnectionState("error");
      setError(
        requestError instanceof Error ? requestError.message : "仿真请求失败",
      );
    } finally {
      setRunning(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    async function load() {
      try {
        const loaded = await fetchDefaultScenario(controller.signal);
        if (!active) return;
        setScenario(copyScenario(loaded));
        setBaselineScenario(copyScenario(loaded));
        setSelectedMissileId(loaded.missiles[0]?.id ?? "M1");
        setSelectedDroneId(loaded.drones[0]?.id ?? "FY1");
        await run(loaded);
      } catch (requestError) {
        if (!active || controller.signal.aborted) return;
        setConnectionState("error");
        setError(
          requestError instanceof Error
            ? `后端尚未连接：${requestError.message}`
            : "后端尚未连接",
        );
      }
    }
    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [run]);

  useEffect(() => {
    if (!playing) return;
    animationTimeRef.current = performance.now();
    let frameId = 0;
    const tick = (now: number) => {
      const elapsed = ((now - animationTimeRef.current) / 1000) * playbackRate;
      animationTimeRef.current = now;
      setCurrentTime((previous) => {
        const next = previous + elapsed;
        if (next >= scenario.duration) {
          setPlaying(false);
          return scenario.duration;
        }
        return next;
      });
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [playing, playbackRate, scenario.duration]);

  const replaceScenario = useCallback((next: ApiScenario) => {
    setScenario(next);
    setResponse(null);
    setCurrentTime(0);
    setPlaying(false);
    setError(null);
  }, []);

  const updateDrone = (droneId: string, patch: Partial<ApiDrone>) => {
    replaceScenario({
      ...scenario,
      drones: scenario.drones.map((drone) =>
        drone.id === droneId ? { ...drone, ...patch } : drone,
      ),
    });
  };

  const updateBomb = (bombId: string, patch: Partial<ApiSmokeBomb>) => {
    replaceScenario({
      ...scenario,
      smoke_bombs: scenario.smoke_bombs.map((bomb) =>
        bomb.id === bombId ? { ...bomb, ...patch } : bomb,
      ),
    });
  };

  const addBomb = () => {
    if (!selectedDrone || selectedBombs.length >= 3) return;
    const nextIndex = [1, 2, 3].find(
      (index) =>
        !scenario.smoke_bombs.some(
          (bomb) => bomb.id === `${selectedDrone.id}-S${index}`,
        ),
    );
    if (!nextIndex) return;
    const lastRelease = Math.max(
      -1,
      ...selectedBombs.map((bomb) => bomb.release_time),
    );
    replaceScenario({
      ...scenario,
      smoke_bombs: [
        ...scenario.smoke_bombs,
        {
          id: `${selectedDrone.id}-S${nextIndex}`,
          drone_id: selectedDrone.id,
          release_time: Math.max(0, lastRelease + 1),
          fuse_delay: 3.6,
          cloud_radius: 10,
          cloud_duration: 20,
          sink_speed: 3,
        },
      ],
    });
  };

  const removeBomb = (bombId: string) => {
    replaceScenario({
      ...scenario,
      smoke_bombs: scenario.smoke_bombs.filter((bomb) => bomb.id !== bombId),
    });
  };

  const reset = () => {
    const next = copyScenario(baselineScenario);
    setSelectedMissileId(next.missiles[0]?.id ?? "M1");
    setSelectedDroneId(next.drones[0]?.id ?? "FY1");
    replaceScenario(next);
    void run(next);
  };

  return (
    <main className="sim-app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">3D</div>
          <div>
            <h1>烟幕干扰三维仿真平台</h1>
            <p>导弹视锥 · 无人机轨迹 · 烟幕遮蔽时间</p>
          </div>
        </div>
        <div className="topbar-actions">
          <div className="connection-status" data-state={connectionState}>
            <span className="connection-dot" />
            {connectionState === "ready"
              ? "计算服务已连接"
              : connectionState === "error"
                ? "计算服务未连接"
                : "正在连接"}
          </div>
          <button className="button" type="button" onClick={reset} disabled={running}>
            恢复默认
          </button>
          <button
            className="button button-primary"
            type="button"
            onClick={() => void run(scenario)}
            disabled={running}
          >
            {running ? "计算中…" : "运行仿真"}
          </button>
        </div>
      </header>

      <section className="workspace">
        <aside className="panel controls-panel">
          <div className="panel-header">
            <h2>场景参数</h2>
            <p>修改参数后点击“运行仿真”，后端将重新计算全部遮蔽区间。</p>
          </div>

          <div className="panel-section">
            <div className="section-heading">
              <h3>判定与时间</h3>
              <span>{scenario.occlusion_mode === "full" ? "严格" : "敏感"}</span>
            </div>
            <div className="field-grid">
              <div className="field field-full">
                <label htmlFor="occlusion-mode">遮蔽判定</label>
                <select
                  id="occlusion-mode"
                  value={scenario.occlusion_mode}
                  onChange={(event) =>
                    replaceScenario({
                      ...scenario,
                      occlusion_mode: event.target.value as "full" | "partial",
                    })
                  }
                >
                  <option value="full">完整遮蔽圆柱目标</option>
                  <option value="partial">任一视线被遮挡</option>
                </select>
              </div>
              <NumericField
                label="仿真时长"
                value={scenario.duration}
                unit="s"
                min={1}
                max={120}
                step={1}
                onChange={(duration) => replaceScenario({ ...scenario, duration })}
              />
              <NumericField
                label="计算步长"
                value={scenario.time_step}
                unit="s"
                min={0.02}
                max={1}
                step={0.01}
                onChange={(time_step) => replaceScenario({ ...scenario, time_step })}
              />
            </div>
          </div>

          <div className="panel-section">
            <div className="section-heading">
              <h3>观察导弹</h3>
              <span>视锥跟随</span>
            </div>
            <div className="segmented" aria-label="选择观察导弹">
              {scenario.missiles.map((missile) => (
                <button
                  key={missile.id}
                  type="button"
                  aria-pressed={selectedMissileId === missile.id}
                  onClick={() => setSelectedMissileId(missile.id)}
                >
                  {missile.id}
                </button>
              ))}
            </div>
          </div>

          <div className="panel-section">
            <div className="section-heading">
              <h3>无人机</h3>
              <span>{scenario.drones.length} 架</span>
            </div>
            <div className="segmented" aria-label="选择编辑无人机">
              {scenario.drones.map((drone) => (
                <button
                  key={drone.id}
                  type="button"
                  aria-pressed={selectedDrone?.id === drone.id}
                  onClick={() => setSelectedDroneId(drone.id)}
                >
                  {drone.id}
                </button>
              ))}
            </div>
            {selectedDrone ? (
              <div className="field-grid field-grid-three" style={{ marginTop: 12 }}>
                <NumericField
                  label="初始 x"
                  value={selectedDrone.initial_position.x}
                  unit="m"
                  step={10}
                  onChange={(x) =>
                    updateDrone(selectedDrone.id, {
                      initial_position: { ...selectedDrone.initial_position, x },
                    })
                  }
                />
                <NumericField
                  label="初始 y"
                  value={selectedDrone.initial_position.y}
                  unit="m"
                  step={10}
                  onChange={(y) =>
                    updateDrone(selectedDrone.id, {
                      initial_position: { ...selectedDrone.initial_position, y },
                    })
                  }
                />
                <NumericField
                  label="初始 z"
                  value={selectedDrone.initial_position.z}
                  unit="m"
                  min={0}
                  step={10}
                  onChange={(z) =>
                    updateDrone(selectedDrone.id, {
                      initial_position: { ...selectedDrone.initial_position, z },
                    })
                  }
                />
                <NumericField
                  label="航向角"
                  value={selectedDrone.heading_deg}
                  unit="°"
                  min={0}
                  max={360}
                  step={1}
                  onChange={(heading_deg) => updateDrone(selectedDrone.id, { heading_deg })}
                />
                <NumericField
                  label="飞行速度"
                  value={selectedDrone.speed}
                  unit="m/s"
                  min={70}
                  max={140}
                  step={1}
                  onChange={(speed) => updateDrone(selectedDrone.id, { speed })}
                />
              </div>
            ) : null}
            <p className="helper-text">航向角以 +x 轴为 0°，俯视时逆时针为正。</p>
          </div>

          <div className="panel-section">
            <div className="section-heading">
              <h3>烟幕弹</h3>
              <button
                type="button"
                className="button button-small"
                onClick={addBomb}
                disabled={!selectedDrone || selectedBombs.length >= 3}
              >
                + 添加
              </button>
            </div>
            {selectedBombs.length ? (
              selectedBombs.map((bomb) => (
                <div className="bomb-card" key={bomb.id}>
                  <div className="bomb-card-header">
                    <strong>{bomb.id}</strong>
                    <button
                      type="button"
                      className="button button-small button-danger"
                      onClick={() => removeBomb(bomb.id)}
                    >
                      删除
                    </button>
                  </div>
                  <div className="field-grid">
                    <NumericField
                      label="投放时刻"
                      value={bomb.release_time}
                      unit="s"
                      min={0}
                      step={0.1}
                      onChange={(release_time) => updateBomb(bomb.id, { release_time })}
                    />
                    <NumericField
                      label="引信延时"
                      value={bomb.fuse_delay}
                      unit="s"
                      min={0}
                      step={0.1}
                      onChange={(fuse_delay) => updateBomb(bomb.id, { fuse_delay })}
                    />
                  </div>
                </div>
              ))
            ) : (
              <div className="empty-state">这架无人机暂未配置烟幕弹。</div>
            )}
            <p className="helper-text">同一架无人机最多 3 枚，投放时刻至少相隔 1 s。</p>
            {error ? <div className="error-banner">{error}</div> : null}
          </div>
        </aside>

        <section className="stage-panel">
          <div className="scene-shell">
            <SimulationScene
              className="scene-canvas"
              currentTime={currentTime}
              config={sceneConfig}
              result={sceneResult}
              selectedMissileId={selectedMissileId}
            />
            <div className="scene-overlay">
              <div className="scene-legend" aria-label="三维场景图例">
                <span className="legend-item">
                  <span className="legend-dot" style={{ background: "#54e1cf" }} />可见视锥
                </span>
                <span className="legend-item">
                  <span className="legend-dot" style={{ background: "#ff596c" }} />遮蔽视锥
                </span>
                <span className="legend-item">
                  <span className="legend-dot" style={{ background: "#d7e7e6" }} />烟幕
                </span>
              </div>
            </div>
          </div>
          <div className="playback">
            <div className="playback-row">
              <button
                type="button"
                className="button play-button"
                aria-label={playing ? "暂停动画" : "播放动画"}
                onClick={() => {
                  if (currentTime >= scenario.duration) setCurrentTime(0);
                  setPlaying((value) => !value);
                }}
              >
                {playing ? "Ⅱ" : "▶"}
              </button>
              <input
                aria-label="仿真时间轴"
                type="range"
                min={0}
                max={scenario.duration}
                step={0.01}
                value={currentTime}
                onChange={(event) => {
                  setPlaying(false);
                  setCurrentTime(Number(event.target.value));
                }}
              />
              <div className="time-readout">
                {currentTime.toFixed(2)} / {scenario.duration.toFixed(1)} s
              </div>
            </div>
            <div className="playback-row" style={{ marginTop: 8 }}>
              <span className="field-label" style={{ margin: 0 }}>播放倍速</span>
              <select
                aria-label="播放倍速"
                value={playbackRate}
                onChange={(event) => setPlaybackRate(Number(event.target.value))}
                style={{ width: 96, minHeight: 30, justifySelf: "start" }}
              >
                <option value={0.5}>0.5×</option>
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={5}>5×</option>
              </select>
              <span className="tag">拖动画面可旋转 · 滚轮缩放</span>
            </div>
            <div className="timeline-track" aria-hidden="true">
              {selectedIntervals.map((interval, index) => (
                <span
                  key={`${interval.start}-${interval.end}-${index}`}
                  className="timeline-interval"
                  style={{
                    left: `${(interval.start / scenario.duration) * 100}%`,
                    width: `${((interval.end - interval.start) / scenario.duration) * 100}%`,
                  }}
                />
              ))}
            </div>
          </div>
        </section>

        <aside className="panel metrics-panel">
          <div className="metrics-hero">
            <span className="eyebrow">{selectedMissileId} 遮蔽统计</span>
            <div className="metric-value">
              {formatNumber(selectedResult?.total_duration, 3)}<small>秒</small>
            </div>
            <div className="metric-subline">
              <span>
                占飞行时间 {selectedResult
                  ? `${((selectedResult.total_duration / selectedResult.impact_time) * 100).toFixed(2)}%`
                  : "--"}
              </span>
              <span className="state-chip" data-blocked={blockedNow}>
                {blockedNow ? "当前已遮蔽" : "当前可见"}
              </span>
            </div>
          </div>

          <div className="panel-section">
            <div className="section-heading">
              <h3>实时状态</h3>
              <span>{currentTime.toFixed(2)} s</span>
            </div>
            <div className="metric-list">
              <div className="metric-row">
                <span>目标遮蔽比例</span>
                <strong>{currentOcclusion ? `${(currentOcclusion.occlusion_ratio * 100).toFixed(1)}%` : "--"}</strong>
              </div>
              <div className="metric-row">
                <span>判定状态</span>
                <strong>{currentOcclusion?.status === "full" ? "完整遮蔽" : currentOcclusion?.status === "partial" ? "部分遮蔽" : "无遮挡"}</strong>
              </div>
              <div className="metric-row">
                <span>生效烟幕</span>
                <strong>{currentOcclusion?.blocking_smoke_ids.join(", ") || "--"}</strong>
              </div>
              <div className="metric-row">
                <span>计算模式</span>
                <strong>{scenario.occlusion_mode === "full" ? "完整目标" : "任一视线"}</strong>
              </div>
            </div>
          </div>

          <div className="panel-section">
            <div className="section-heading">
              <h3>有效区间</h3>
              <span>{selectedIntervals.length} 段</span>
            </div>
            <div className="interval-list">
              {selectedIntervals.length ? (
                selectedIntervals.map((interval, index) => (
                  <div className="interval-row" key={`${interval.start}-${index}`}>
                    <span>区间 {index + 1}</span>
                    <strong>{interval.duration.toFixed(3)} s</strong>
                    <small>{interval.start.toFixed(3)} → {interval.end.toFixed(3)} s</small>
                  </div>
                ))
              ) : (
                <div className="empty-state">运行仿真后显示遮蔽区间。</div>
              )}
            </div>
          </div>

          <div className="panel-section">
            <div className="section-heading">
              <h3>烟幕弹事件</h3>
              <span>{response?.smoke_bomb_events.length ?? 0} 枚</span>
            </div>
            <div className="bomb-result-list">
              {response?.smoke_bomb_events.length ? (
                response.smoke_bomb_events.map((event) => (
                  <div className="bomb-result-row" key={event.smoke_bomb_id}>
                    <span>{event.smoke_bomb_id}</span>
                    <strong>{event.detonation_time.toFixed(2)} s 起爆</strong>
                    <small>
                      起爆点 ({event.detonation_point.x.toFixed(1)}, {event.detonation_point.y.toFixed(1)}, {event.detonation_point.z.toFixed(1)})
                    </small>
                  </div>
                ))
              ) : (
                <div className="empty-state">暂无已计算的烟幕弹事件。</div>
              )}
            </div>
          </div>

          <div className="panel-section">
            <p className="helper-text" style={{ margin: 0 }}>
              计算接口：{simulationApiUrl()}。三维中的目标和烟幕符号为便于观察而放大，后端仍使用米制坐标与真实半径。
            </p>
          </div>
        </aside>
      </section>
    </main>
  );
}
