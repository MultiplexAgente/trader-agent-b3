"""
train_ppo_agent.py
Reinforcement Learning (Gymnasium + PPO via Stable-Baselines3) para WIN e WDO.
- Ações: 0=WAIT, 1=BUY, 2=SELL, 3=HOLD, 4=CLOSE
- Treinado exclusivamente em dados históricos (70% treino / 30% teste cego).
- Recompensa considera resultado líquido, custos B3, slippage, drawdown e violações de regras.
- NUNCA envia ordens diretamente à plataforma — gera apenas política recomendada para o Decision Engine.
"""

import json
import os
from datetime import datetime, timezone
import numpy as np
import pandas as pd
import gymnasium as gym
from gymnasium import spaces
from stable_baselines3 import PPO

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DATA_DIR = os.path.join(ROOT, 'data')
ART_DIR = os.path.join(ROOT, 'ml', 'artifacts')
RL_OUT = os.path.join(DATA_DIR, 'rl-ppo-evaluation.json')
os.makedirs(ART_DIR, exist_ok=True)


class B3TradingEnv(gym.Env):
    metadata = {'render_modes': []}

    def __init__(self, df: pd.DataFrame, ativo: str = 'WDO'):
        super().__init__()
        self.df = df.reset_index(drop=True)
        self.ativo = ativo
        self.is_wdo = ativo == 'WDO'
        self.point_val = 10.0 if self.is_wdo else 0.2
        self.slip_pts = 0.5 if self.is_wdo else 15.0
        self.cost_brl = 3.0 if self.is_wdo else 1.0
        self.stop_pts = 6.0 if self.is_wdo else 250.0
        self.target_pts = 10.0 if self.is_wdo else 400.0

        # Ações: 0=WAIT, 1=BUY, 2=SELL, 3=HOLD, 4=CLOSE
        self.action_space = spaces.Discrete(5)
        # Observação: [vwap_dist, ema_spread, rsi_norm, atr_norm, delta_norm, hour_norm, pos_side, unrealized_r, dd_norm]
        self.observation_space = spaces.Box(low=-10.0, high=10.0, shape=(9,), dtype=np.float32)
        self.reset()

    def _get_obs(self):
        row = self.df.iloc[self.idx]
        scale = 10.0 if self.is_wdo else 300.0
        unr_r = 0.0
        if self.pos_side != 0:
            pts = (row['close'] - self.entry_px) if self.pos_side == 1 else (self.entry_px - row['close'])
            unr_r = np.clip(pts / self.stop_pts, -3.0, 5.0)
        return np.array([
            np.clip(row['vwap_dist'] / scale, -5, 5),
            np.clip(row['ema_spread'] / scale, -5, 5),
            np.clip((row['rsi'] - 50.0) / 50.0, -1, 1),
            np.clip(row['atr'] / scale, 0, 5),
            np.clip(row['delta_norm'], -5, 5),
            row['hour'] / 24.0,
            float(self.pos_side),
            float(unr_r),
            np.clip(self.max_dd / 300.0, 0, 5)
        ], dtype=np.float32)

    def reset(self, seed=None, options=None):
        super().reset(seed=seed)
        self.idx = 0
        self.pos_side = 0
        self.entry_px = 0.0
        self.equity = 0.0
        self.peak = 0.0
        self.max_dd = 0.0
        self.trades = 0
        self.wins = 0
        return self._get_obs(), {}

    def step(self, action: int):
        row = self.df.iloc[self.idx]
        px = float(row['close'])
        reward = 0.0

        # Aplica stop/alvo estrutural se posicionado
        if self.pos_side != 0:
            hit_stop = (row['low'] <= self.entry_px - self.stop_pts) if self.pos_side == 1 else (row['high'] >= self.entry_px + self.stop_pts)
            hit_target = (row['high'] >= self.entry_px + self.target_pts) if self.pos_side == 1 else (row['low'] <= self.entry_px - self.target_pts)
            if hit_stop:
                pnl = (-self.stop_pts - self.slip_pts) * self.point_val - self.cost_brl
                self._close_pos(pnl)
                reward += pnl / 50.0
            elif hit_target:
                pnl = (self.target_pts - self.slip_pts) * self.point_val - self.cost_brl
                self._close_pos(pnl)
                reward += pnl / 50.0

        # Interpreta ação do agente
        if action == 1:  # BUY
            if self.pos_side == 0:
                self.pos_side = 1
                self.entry_px = px + self.slip_pts
            else:
                reward -= 0.15  # penalidade por violar regra de 1 posição por vez
        elif action == 2:  # SELL
            if self.pos_side == 0:
                self.pos_side = -1
                self.entry_px = px - self.slip_pts
            else:
                reward -= 0.15
        elif action == 4:  # CLOSE
            if self.pos_side != 0:
                pts = (px - self.entry_px) if self.pos_side == 1 else (self.entry_px - px)
                pnl = (pts - self.slip_pts) * self.point_val - self.cost_brl
                self._close_pos(pnl)
                reward += pnl / 50.0
            else:
                reward -= 0.05
        elif action == 3 and self.pos_side == 0:
            reward -= 0.02  # HOLD sem posição

        self.idx += 1
        terminated = self.idx >= len(self.df) - 1
        if terminated and self.pos_side != 0:
            pts = (px - self.entry_px) if self.pos_side == 1 else (self.entry_px - px)
            pnl = (pts - self.slip_pts) * self.point_val - self.cost_brl
            self._close_pos(pnl)
            reward += pnl / 50.0

        return self._get_obs(), float(reward), terminated, False, {
            'equity': self.equity, 'max_dd': self.max_dd, 'trades': self.trades, 'wins': self.wins
        }

    def _close_pos(self, pnl_brl: float):
        self.equity += pnl_brl
        self.trades += 1
        if pnl_brl > 0:
            self.wins += 1
        if self.equity > self.peak:
            self.peak = self.equity
        self.max_dd = max(self.max_dd, self.peak - self.equity)
        self.pos_side = 0
        self.entry_px = 0.0


def load_rl_df(ativo: str) -> pd.DataFrame:
    fname = 'candles-1m-win-real.json' if ativo == 'WIN' else 'candles-1m-wdo-real.json'
    with open(os.path.join(DATA_DIR, fname), 'r', encoding='utf-8') as f:
        raw = json.load(f)
    df = pd.DataFrame(raw)
    df['dt'] = pd.to_datetime(df['timestamp'], unit='ms', utc=True)
    df = df.sort_values('dt').set_index('dt')
    agg = df.resample('5min').agg({
        'open': 'first', 'high': 'max', 'low': 'min', 'close': 'last', 'volume': 'sum', 'delta': 'sum'
    }).dropna(subset=['open', 'close']).reset_index()
    agg['day'] = agg['dt'].dt.strftime('%Y-%m-%d')
    agg['hour'] = (agg['dt'].dt.hour - 3) % 24
    tp = (agg['high'] + agg['low'] + agg['close']) / 3.0
    agg['vwap'] = (tp * agg['volume'].clip(lower=1)).groupby(agg['day']).cumsum() / agg['volume'].clip(lower=1).groupby(agg['day']).cumsum()
    agg['ema9'] = agg['close'].ewm(span=9, adjust=False).mean()
    agg['ema21'] = agg['close'].ewm(span=21, adjust=False).mean()
    agg['vwap_dist'] = agg['close'] - agg['vwap']
    agg['ema_spread'] = agg['ema9'] - agg['ema21']
    tr = pd.concat([agg['high'] - agg['low'], (agg['high'] - agg['close'].shift(1)).abs(), (agg['low'] - agg['close'].shift(1)).abs()], axis=1).max(axis=1)
    agg['atr'] = tr.rolling(14, min_periods=1).mean()
    chg = agg['close'].diff().fillna(0)
    up = chg.clip(lower=0).rolling(9, min_periods=1).mean()
    dn = (-chg.clip(upper=0)).rolling(9, min_periods=1).mean().replace(0, 1e-6)
    agg['rsi'] = 100.0 - (100.0 / (1.0 + up / dn))
    std_d = max(1.0, float(agg['delta'].std()))
    agg['delta_norm'] = agg['delta'] / std_d
    return agg.iloc[25:].reset_index(drop=True)


def train_and_eval(ativo: str, timesteps: int = 8000):
    df = load_rl_df(ativo)
    split = int(len(df) * 0.70)
    train_env = B3TradingEnv(df.iloc[:split], ativo=ativo)
    test_env = B3TradingEnv(df.iloc[split:], ativo=ativo)

    model = PPO('MlpPolicy', train_env, verbose=0, learning_rate=3e-4, n_steps=512, batch_size=64, seed=42)
    model.learn(total_timesteps=timesteps)
    out_zip = os.path.join(ART_DIR, f'ppo_{ativo.lower()}_policy.zip')
    model.save(out_zip)

    obs, _ = test_env.reset()
    done = False
    info = {}
    while not done:
        action, _ = model.predict(obs, deterministic=True)
        obs, _, done, _, info = test_env.step(int(action))

    wr = round((info.get('wins', 0) / max(1, info.get('trades', 0))) * 100.0, 1)
    return {
        'ativo': ativo,
        'policyPath': out_zip,
        'timesteps': timesteps,
        'blindTestTrades': int(info.get('trades', 0)),
        'blindTestWinRatePct': wr,
        'blindTestNetBRL': round(float(info.get('equity', 0.0)), 2),
        'blindTestMaxDrawdownBRL': round(float(info.get('max_dd', 0.0)), 2)
    }


def main():
    report = {
        'generatedAt': datetime.now(timezone.utc).isoformat(),
        'algorithm': 'PPO (Stable-Baselines3 + Gymnasium)',
        'directExecutionAllowed': False,
        'assets': {
            'WDO': train_and_eval('WDO', timesteps=8000),
            'WIN': train_and_eval('WIN', timesteps=8000)
        }
    }
    with open(RL_OUT, 'w', encoding='utf-8') as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
