"""
train_supervised_models.py
Supervised Learning (LightGBM, XGBoost, CatBoost, Logistic Regression baseline)
para os 8 modelos independentes WIN e WDO:
  - WIN_ENTRY_CLASSIFIER, WDO_ENTRY_CLASSIFIER
  - WIN_SETUP_CLASSIFIER, WDO_SETUP_CLASSIFIER
  - WIN_EXIT_CLASSIFIER,  WDO_EXIT_CLASSIFIER
  - WIN_REGIME_CLASSIFIER, WDO_REGIME_CLASSIFIER

Separação cronológica estrita (70% treino / 30% teste fora da amostra) — ZERO vazamento temporal.
"""

import json
import os
import pickle
import sqlite3
from datetime import datetime, timezone
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, brier_score_loss
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline

try:
    import lightgbm as lgb
except Exception:
    lgb = None
try:
    import xgboost as xgb
except Exception:
    xgb = None
try:
    from catboost import CatBoostClassifier
except Exception:
    CatBoostClassifier = None

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
DATA_DIR = os.path.join(ROOT, 'data')
ART_DIR = os.path.join(ROOT, 'ml', 'artifacts')
DB_PATH = os.path.join(DATA_DIR, 'trader_agent_learning.db')
METRICS_OUT = os.path.join(DATA_DIR, 'ml-supervised-metrics.json')
os.makedirs(ART_DIR, exist_ok=True)


def load_5m_dataset(ativo: str) -> pd.DataFrame:
    fname = 'candles-1m-win-real.json' if ativo == 'WIN' else 'candles-1m-wdo-real.json'
    fpath = os.path.join(DATA_DIR, fname)
    with open(fpath, 'r', encoding='utf-8') as f:
        raw = json.load(f)
    df = pd.DataFrame(raw)
    df['dt'] = pd.to_datetime(df['timestamp'], unit='ms', utc=True)
    df = df.sort_values('dt').set_index('dt')
    agg = df.resample('5min').agg({
        'open': 'first', 'high': 'max', 'low': 'min', 'close': 'last',
        'volume': 'sum', 'buyerVolume': 'sum', 'sellerVolume': 'sum', 'delta': 'sum'
    }).dropna(subset=['open', 'close']).reset_index()

    agg['day'] = agg['dt'].dt.strftime('%Y-%m-%d')
    agg['hour'] = (agg['dt'].dt.hour - 3) % 24
    tp = (agg['high'] + agg['low'] + agg['close']) / 3.0
    agg['cum_pv'] = (tp * agg['volume'].clip(lower=1)).groupby(agg['day']).cumsum()
    agg['cum_v'] = agg['volume'].clip(lower=1).groupby(agg['day']).cumsum()
    agg['vwap'] = agg['cum_pv'] / agg['cum_v']
    agg['cum_delta'] = agg['delta'].groupby(agg['day']).cumsum()

    agg['ema9'] = agg['close'].ewm(span=9, adjust=False).mean()
    agg['ema21'] = agg['close'].ewm(span=21, adjust=False).mean()
    agg['ema200'] = agg['close'].ewm(span=200, adjust=False).mean()
    tr = pd.concat([
        agg['high'] - agg['low'],
        (agg['high'] - agg['close'].shift(1)).abs(),
        (agg['low'] - agg['close'].shift(1)).abs()
    ], axis=1).max(axis=1)
    agg['atr'] = tr.rolling(14, min_periods=1).mean()
    chg = agg['close'].diff().fillna(0)
    up = chg.clip(lower=0).rolling(9, min_periods=1).mean()
    dn = (-chg.clip(upper=0)).rolling(9, min_periods=1).mean().replace(0, 1e-6)
    agg['rsi'] = 100.0 - (100.0 / (1.0 + up / dn))

    agg['vwap_dist'] = agg['close'] - agg['vwap']
    agg['ema_spread'] = agg['ema9'] - agg['ema21']
    agg['dist_ema9'] = agg['close'] - agg['ema9']
    agg['dist_ema200'] = agg['close'] - agg['ema200']
    agg['body_pts'] = agg['close'] - agg['open']
    agg['range_pts'] = agg['high'] - agg['low']
    tot_flow = (agg['buyerVolume'] + agg['sellerVolume']).replace(0, 1)
    agg['agg_buy_pct'] = (agg['buyerVolume'] / tot_flow) * 100.0
    agg['delta_slope'] = agg['cum_delta'].diff(3).fillna(0)

    # Labels Triple-Barrier (alvo antes do stop = 1, stop antes do alvo = 2, timeout = 0)
    is_wdo = ativo == 'WDO'
    stop_pts = 6.0 if is_wdo else 250.0
    target_pts = 10.0 if is_wdo else 400.0
    closes = agg['close'].values
    highs = agg['high'].values
    lows = agg['low'].values
    days = agg['day'].values
    n = len(agg)

    entry_lbl = np.zeros(n, dtype=int)
    exit_rev_lbl = np.zeros(n, dtype=int)
    setup_lbl = np.zeros(n, dtype=int)
    regime_lbl = np.zeros(n, dtype=int)

    for i in range(n - 1):
        side_buy = agg['ema_spread'].iloc[i] >= 0
        c0 = closes[i]
        outcome = 0
        for j in range(i + 1, min(n, i + 13)):
            if days[j] != days[i]:
                break
            if side_buy:
                if lows[j] <= c0 - stop_pts:
                    outcome = 2
                    break
                if highs[j] >= c0 + target_pts:
                    outcome = 1
                    break
            else:
                if highs[j] >= c0 + stop_pts:
                    outcome = 2
                    break
                if lows[j] <= c0 - target_pts:
                    outcome = 1
                    break
        entry_lbl[i] = outcome
        # Setup quality: 1 se atingiu alvo (1), 0 caso contrário
        setup_lbl[i] = 1 if outcome == 1 else 0
        # Exit reversal: 1 se reverteu contra a direção nas próximas 3 barras
        if i + 3 < n and days[i + 3] == days[i]:
            move3 = closes[i + 3] - c0
            exit_rev_lbl[i] = 1 if ((side_buy and move3 <= -stop_pts * 0.6) or (not side_buy and move3 >= stop_pts * 0.6)) else 0
        # Regime label: 0=LATERAL, 1=ALTA, 2=BAIXA
        sp = abs(agg['ema_spread'].iloc[i])
        if sp < agg['atr'].iloc[i] * 0.35:
            regime_lbl[i] = 0
        else:
            regime_lbl[i] = 1 if agg['ema_spread'].iloc[i] > 0 else 2

    agg['y_entry'] = entry_lbl
    agg['y_setup'] = setup_lbl
    agg['y_exit'] = exit_rev_lbl
    agg['y_regime'] = regime_lbl
    return agg.iloc[30:-13].reset_index(drop=True)


FEATURE_COLS = [
    'hour', 'vwap_dist', 'ema_spread', 'dist_ema9', 'dist_ema200',
    'atr', 'rsi', 'body_pts', 'range_pts', 'agg_buy_pct', 'delta', 'delta_slope', 'volume'
]


def build_models(is_multiclass: bool):
    models = {
        'LogisticRegression': Pipeline([('scaler', StandardScaler()), ('clf', LogisticRegression(max_iter=400))])
    }
    if lgb is not None:
        models['LightGBM'] = lgb.LGBMClassifier(n_estimators=80, learning_rate=0.05, num_leaves=23, random_state=42, verbose=-1)
    if xgb is not None:
        models['XGBoost'] = xgb.XGBClassifier(
            n_estimators=80, learning_rate=0.05, max_depth=4, random_state=42,
            eval_metric='mlogloss' if is_multiclass else 'logloss', verbosity=0
        )
    if CatBoostClassifier is not None:
        models['CatBoost'] = CatBoostClassifier(iterations=80, learning_rate=0.06, depth=4, random_seed=42, verbose=0)
    return models


def train_for_asset(ativo: str, db_conn=None):
    df = load_5m_dataset(ativo)
    split = int(len(df) * 0.70)
    X_train = df[FEATURE_COLS].iloc[:split].fillna(0).values
    X_test = df[FEATURE_COLS].iloc[split:].fillna(0).values

    tasks = [
        (f'{ativo}_ENTRY_CLASSIFIER', 'y_entry', True),
        (f'{ativo}_SETUP_CLASSIFIER', 'y_setup', False),
        (f'{ativo}_EXIT_CLASSIFIER', 'y_exit', False),
        (f'{ativo}_REGIME_CLASSIFIER', 'y_regime', True)
    ]

    results = {}
    for model_name, y_col, is_multi in tasks:
        y_train = df[y_col].iloc[:split].values
        y_test = df[y_col].iloc[split:].values
        if len(np.unique(y_train)) < 2:
            continue

        task_res = {}
        best_algo = None
        best_acc = -1.0
        best_obj = None

        for algo_name, clf in build_models(is_multi).items():
            try:
                clf.fit(X_train, y_train)
                preds = clf.predict(X_test)
                acc = float(accuracy_score(y_test, preds))
                brier = 0.25
                if hasattr(clf, 'predict_proba'):
                    proba = clf.predict_proba(X_test)
                    if not is_multi and proba.shape[1] >= 2:
                        brier = float(brier_score_loss(y_test, proba[:, 1]))
                    elif is_multi:
                        y_bin = (y_test == 1).astype(int)
                        p1 = proba[:, 1] if proba.shape[1] > 1 else proba[:, 0]
                        brier = float(brier_score_loss(y_bin, p1))
                task_res[algo_name] = {'accuracy': round(acc, 4), 'brier_score': round(brier, 4)}
                if acc > best_acc:
                    best_acc = acc
                    best_algo = algo_name
                    best_obj = clf
            except Exception as exc:
                task_res[algo_name] = {'error': str(exc)}

        art_path = os.path.join(ART_DIR, f'{model_name}.pkl')
        if best_obj is not None:
            with open(art_path, 'wb') as f:
                pickle.dump({'model': best_obj, 'features': FEATURE_COLS, 'algorithm': best_algo, 'ativo': ativo}, f)

        results[model_name] = {
            'bestAlgorithm': best_algo,
            'bestAccuracy': round(best_acc, 4),
            'artifactPath': art_path,
            'trainRows': int(split),
            'testRows': int(len(df) - split),
            'algorithms': task_res
        }

        if db_conn is not None and best_algo is not None:
            model_id = f'{model_name}_{best_algo}_v1'
            now_iso = datetime.now(timezone.utc).isoformat()
            db_conn.execute(
                'INSERT OR REPLACE INTO model_registry (model_id, model_name, ativo, algorithm, version, role, artifact_path, created_at, promoted_at, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                (model_id, model_name, ativo, best_algo, '1.0.0', 'CHAMPION', art_path, now_iso, now_iso, json.dumps(task_res))
            )
            db_conn.execute(
                'INSERT INTO model_metrics (model_id, evaluated_at, split, accuracy, brier_score, metrics_json) VALUES (?, ?, ?, ?, ?, ?)',
                (model_id, now_iso, 'OUT_OF_SAMPLE', round(best_acc, 4), task_res[best_algo]['brier_score'], json.dumps(task_res))
            )
    return results


def main():
    conn = sqlite3.connect(DB_PATH) if os.path.exists(DB_PATH) else None
    summary = {
        'generatedAt': datetime.now(timezone.utc).isoformat(),
        'libraries': {
            'lightgbm': lgb is not None,
            'xgboost': xgb is not None,
            'catboost': CatBoostClassifier is not None,
            'sklearn': True
        },
        'models': {}
    }
    for ativo in ['WDO', 'WIN']:
        summary['models'].update(train_for_asset(ativo, conn))
    if conn is not None:
        conn.commit()
        conn.close()
    with open(METRICS_OUT, 'w', encoding='utf-8') as f:
        json.dump(summary, f, indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
