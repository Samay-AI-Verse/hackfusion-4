"""Live 30-category + confusing-pair semantic classification benchmark for SamadhanSetu.

Usage (from repo root):
    ..\\ai-core\\.venv\\Scripts\\python.exe scripts\\evaluate_categories.py
"""

from __future__ import annotations

import sys
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[1]
load_dotenv(REPO_ROOT / "main.env")
load_dotenv(REPO_ROOT / "infrastructure" / ".env")
sys.path.insert(0, str(REPO_ROOT / "ai-core"))
sys.path.insert(0, str(REPO_ROOT / "ai-core" / "tests"))

from fakes import CsvCategoryCatalog, CsvDepartmentDirectory
from samadhan_ai.config import AICoreSettings
from samadhan_ai.contracts import IntakeDraftInput
from samadhan_ai.nodes.intake_node import IntakeAgent
from samadhan_ai.observability.langfuse_setup import LangfuseManager

BENCHMARK_CASES: list[tuple[str, str]] = [
    ("C001", "Nanded Airport road var khup mothe khadde padle aahet 10 divasapasun"),
    ("C002", "Station road varcha footpath purn tutla aahe, chalne mushkil zala aahe"),
    ("C003", "Panchayat samiti samor pinyachya panyachi main pipeline futli aahe, swachha pani vahat aahe"),
    ("C004", "Pichle paanch dino se nal mein sirf hawa aa rahi hai, paani bilkul nahi"),
    ("C005", "Nal se ganda aur badbudar pila paani aa raha hai 3 din se"),
    ("C006", "Hamare mohalle mein 4 din se kachra gaadi nahi aayi, dustbin bhar gaya hai"),
    ("C007", "Khuli jagah pe sab log kachra phek rahe hain, illegal garbage dump ban gaya hai"),
    ("C008", "Gali mein gatar ka ganda pani leak ho raha hai aur naali jaam hai 3 din se"),
    ("C008", "manje gatar cha pani leake hot aahe khup"),
    ("C009", "Raat mein hamari colony ki streetlight band hai, poora andhera rehta hai"),
    ("C010", "Road par bijli ka khula live taar latak raha hai, spark ho raha hai, shock ka khatra"),
    ("C011", "Gaon ke primary health centre mein doctor nahi milte aur dawaiyan bhi khatam hain"),
    ("C012", "Bus stand ka public toilet bahut ganda hai, safai nahi hoti, bimari fail rahi hai"),
    ("C013", "Mera caste aur income certificate 2 mahine se tehsil office mein pending hai"),
    ("C014", "Mere 7/12 utara mein galat naam chadh gaya hai, mutation correction chahiye"),
    ("C015", "Gaon ke gram panchayat water tank aur village civic office ka kaam ruka hua hai"),
    ("C016", "Public park ke benches tut gaye hain aur ghas bahut badh gayi hai"),
    ("C017", "College ke bahar ladkiyon ko roz cheda jaata hai, harassment ho raha hai"),
    ("C018", "Yahan ek dukan par 10 saal ke bachche se child labour karwaya ja raha hai"),
    ("C019", "Meri old age pension scheme aur scholarship ka paisa 3 mahine se nahi aaya"),
    ("C020", "Government school ki chhat tapak rahi hai aur bachchon ke liye toilet nahi hai"),
    ("C021", "Bus stand ka shelter tut gaya hai aur subah ki ST bus roz late aati hai"),
    ("C022", "Kisanon ko fasal ke liye beej aur khaad ki kheti salah nahi mil rahi hai"),
    ("C023", "Khet tak jaane wali nahar yaani irrigation canal block ho gayi hai"),
    ("C024", "Gaon ke pashu aspatal mein gay ke ilaj aur vaccination ke liye vet doctor nahi hai"),
    ("C025", "Ration shop wala dealer kam anaaj de raha hai aur zyada paisa maang raha hai"),
    ("C026", "Yahan kuch log hinsa aur dhamki de rahe hain, turant jaan ka khatra hai"),
    ("C027", "Tez baarish se gharon mein baadh ka paani ghus gaya hai aur ped gir gaya hai"),
    ("C028", "Meri complaint galat department mein chali gayi hai, sahi jagah route karein"),
    ("C029", "Maine pehle 3 baar complaint ki thi par aaj tak problem solve nahi hui, ignored hai"),
    ("C030", "Hospital mein mujhe ilaj se mana kiya gaya aur meri medical privacy breach hui"),
]


def main() -> int:
    settings = AICoreSettings()
    agent = IntakeAgent(settings=settings, langfuse=LangfuseManager(settings))
    cats = CsvCategoryCatalog().list_categories()
    depts = CsvDepartmentDirectory().list_departments()

    passed = 0
    failed: list[tuple[str, str, str, str]] = []
    for expected, text in BENCHMARK_CASES:
        out = agent.extract_draft(IntakeDraftInput(raw_text=text), categories=cats, departments=depts)
        got = out.extraction.suggested_category_id
        ok = got == expected
        if ok:
            passed += 1
            print(f"PASS {expected} -> {got} ({out.extraction.suggested_subcategory})")
        else:
            failed.append((expected, got, out.extraction.suggested_subcategory, text))
            print(f"FAIL {expected} -> GOT {got} ({out.extraction.suggested_subcategory}) | {text}")

    print(f"\nSCORE: {passed}/{len(BENCHMARK_CASES)}")
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
