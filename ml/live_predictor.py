"""
live_predictor.py
Worker persistente stdin/stdout (JSON lines) para inferência em tempo real (~5ms)
dos Ensembles LightGBM + XGBoost + CatBoost treinados em ml/artifacts/.
"""

import json
import os
import pickle
import sys
import warnings

import numpy as np

warnings.filterwarnings("ignore")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARTIFACTS_DIR = os.path.join(ROOT, "ml", "artifacts")

LOADED = {}


def load_models():
    for asset in ("wdo", "win"):
        for side in ("buy", "sell"):
            p = os.path.join(ARTIFACTS_DIR, f"{asset}_{side}_ensemble.pkl")
            if os.path.exists(p):
                with open(p, "rb") as f:
                    LOADED[f"{asset.upper()}_{side.upper()}"] = pickle.load(f)


def predict_one(req):
    asset = str(req.get("ativo", "WDO")).upper()
    feats = req.get("features", {}) or {}
    out = {"ok": True, "ativo": asset, "available": False, "buyProb": 0.5, "sellProb": 0.5, "recommendedSide": "WAIT", "edge": 0.0}

    buy_pkg = LOADED.get(f"{asset}_BUY")
    sell_pkg = LOADED.get(f"{asset}_SELL")
    if not buy_pkg or not sell_pkg:
        return out

    cols = buy_pkg["featureCols"]
    vec = np.array([[float(feats.get(c, 0.0) or 0.0) for c in cols]], dtype=float)

    def ens_prob(pkg):
        m = pkg["models"]
        p1 = float(m["lgb"].predict_proba(vec)[0, 1])
        p2 = float(m["xgb"].predict_proba(vec)[0, 1])
        p3 = float(m["cat"].predict_proba(vec)[0, 1])
        return (p1 + p2 + p3) / 3.0

    p_buy = ens_prob(buy_pkg)
    p_sell = ens_prob(sell_pkg)
    th_buy = float(buy_pkg.get("recommendedThreshold", 0.50))
    th_sell = float(sell_pkg.get("recommendedThreshold", 0.50))

    rec = "WAIT"
    if p_buy >= th_buy and p_buy >= p_sell + 0.04:
        rec = "BUY"
    elif p_sell >= th_sell and p_sell >= p_buy + 0.04:
        rec = "SELL"

    out["available"] = True
    out["buyProb"] = round(p_buy * 100.0, 1)
    out["sellProb"] = round(p_sell * 100.0, 1)
    out["buyThresholdPct"] = round(th_buy * 100.0, 1)
    out["sellThresholdPct"] = round(th_sell * 100.0, 1)
    out["recommendedSide"] = rec
    out["edge"] = round((p_buy - p_sell) * 100.0, 1)
    return out


def main():
    load_models()
    sys.stdout.write(json.dumps({"ready": True, "modelsLoaded": list(LOADED.keys())}) + "\n")
    sys.stdout.flush()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            if req.get("cmd") == "reload":
                load_models()
                res = {"ok": True, "reloaded": True, "modelsLoaded": list(LOADED.keys())}
            else:
                res = predict_one(req)
        except Exception as e:
            res = {"ok": False, "error": str(e)}
        sys.stdout.write(json.dumps(res) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
