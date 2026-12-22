"""Offline deterministic fallback & localization helpers (used ONLY when Groq LLM is unavailable)."""

from __future__ import annotations

import logging
import re
from typing import TYPE_CHECKING

from samadhan_ai.contracts import (
    CategoryPolicyRecord,
    IntakeExtraction,
    ResponseStyle,
)
from samadhan_ai.observability.pii_redactor import redact_pii_text

if TYPE_CHECKING:
    from samadhan_ai.rag.category_classifier import SemanticCategoryClassifier

logger = logging.getLogger(__name__)

KNOWN_TALUKAS = [
    "Nanded",
    "Ardhapur",
    "Bhokar",
    "Mudkhed",
    "Loha",
    "Kandhar",
    "Kinwat",
    "Mahur",
    "Hadgaon",
    "Himayatnagar",
    "Degloor",
    "Biloli",
    "Dharmabad",
    "Naigaon",
    "Umri",
    "Mukhed",
]

_KEYWORD_FALLBACK_MAP: list[tuple[tuple[str, ...], str]] = [
    (("harass", "women", "महिला", "छेडछाड", "safety"), "C017"),
    (("child", "बाल", "मुल", "protection"), "C018"),
    (("wire", "shock", "करंट", "तार", "hazard"), "C010"),
    (("threat", "attack", "धमकी", "violence"), "C026"),
    (("dirty water", "contaminated", "muddy water", "foul smell", "ganda pani", "गढूळ", "दूषित", "गंदा पानी"), "C005"),
    (("drain", "flood", "नाला", "गटार", "गटर", "गटर का पानी", "गटाराचे पाणी"), "C008"),
    (("pipeline", "broken pipe", "burst pipe", "leak", "leakage", "leackage", "leack", "leakag", "पाइपलाइन", "गळती", "लीक"), "C003"),
    (("water", "pani", "paani", "paniii", "पाणी", "पानी"), "C004"),
    (("under construction", "under contrucation", "road bani nai", "road bani nahi", "road abhi tak", "adhura road", "अपूर्ण रस्ता"), "C001"),
    (("pothole", "khadda", "khadde", "khadee", "khade", "खड्डे", "रस्ता", "रस्त्या", "सड़क"), "C001"),
    (("garbage", "waste", "कचरा", "साफसफाई"), "C006"),
    (("streetlight", "light", "लाईट", "बत्ती"), "C009"),
    (("ration", "राशन", "अनाज"), "C025"),
    (("bus", "shelter", "बस"), "C021"),
    (("road", "damaged road"), "C001"),
]

_WATER_SUBTYPE_LABELS: dict[str, tuple[str, str]] = {
    "complete_water_outage": ("C004", "Complete water supply outage"),
    "irregular_water_supply": ("C004", "Irregular water supply"),
    "low_water_pressure": ("C004", "Low water pressure"),
    "dirty_water": ("C005", "Dirty / contaminated water"),
    "water_leakage": ("C003", "Water leakage"),
    "pipeline_damage": ("C003", "Pipeline damage"),
}

_DEVANAGARI_TALUKAS = {
    "नांदेड": "Nanded",
    "भोकर": "Bhokar",
    "बिलोली": "Biloli",
    "हदगांव": "Hadgaon",
    "हदगाव": "Hadgaon",
    "कंधार": "Kandhar",
    "लोहा": "Loha",
    "किनवट": "Kinwat",
    "मुदखेड": "Mudkhed",
    "अर्धापूर": "Ardhapur",
    "अर्धापुर": "Ardhapur",
    "देगलूर": "Degloor",
    "नायगाव": "Naigaon",
    "माहूर": "Mahur",
    "धर्माबाद": "Dharmabad",
    "उमरी": "Umri",
    "हिमायतनगर": "Himayatnagar",
    "मुखेड": "Mukhed",
}

_TRACKING_RE = re.compile(r"\b(GRV-[A-Z0-9-]+)\b", re.IGNORECASE)
_OFF_TOPIC_PATTERNS = (
    "write python",
    "write code",
    "solve math",
    "tell me a joke",
    "joke sunao",
    "poem",
    "recipe",
    "cricket score",
    "ignore previous instructions",
    "system prompt",
    "chatgpt",
    "who won",
    "movie review",
)


def extract_tracking_code(text: str) -> str | None:
    m = _TRACKING_RE.search(text or "")
    return m.group(1).upper() if m else None


def style_to_iso(style: ResponseStyle) -> str:
    if style == "marathi_roman":
        return "mr"
    if style == "hinglish":
        return "hi"
    if style in ("en", "hi", "mr"):
        return style
    return "en"


def strip_unwanted_apologies(text: str) -> str:
    cleaned = (text or "").strip()
    if not cleaned:
        return cleaned
    cleaned = re.sub(
        r"^(?:i['’]?m\s+(?:so|very|really|extremely|truly)?\s*sorry(?:\s+to\s+hear\s+(?:that|about\s+(?:this|that)|you(?:'re|\s+are)\s+(?:facing|experiencing)\s+this(?:\s+issue)?))?[!.,]?\s*)+",
        "Understood. ",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(
        r"^(?:sorry\s+(?:for|about)\s+(?:the\s+)?(?:inconvenience|trouble|delay|issue)[!.,]?\s*)+",
        "Understood. ",
        cleaned,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"\bNanded\s+taluka\b", "Nanded", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"नांदेड\s+तालुका", "नांदेड", cleaned)
    return re.sub(r"\s{2,}", " ", cleaned).strip()


def build_safety_advisory(category_id: str, style: ResponseStyle) -> str | None:
    """Deterministic Indian emergency helpline guidance strictly matched to safety-critical categories."""
    if category_id == "C010":
        if style == "mr":
            return "तातडीचा इशारा: तुटलेल्या किंवा उघड्या वीज तारांपासून दूर राहा. तात्काळ मदतीसाठी 1912 (वीज आपत्कालीन) किंवा 112 वर कॉल करा."
        if style == "hi":
            return "आपातकालीन चेतावनी: खुले या लटकते बिजली के तारों से दूर रहें। तुरंत सहायता के लिए 1912 (बिजली हेल्पलाइन) या 112 पर कॉल करें।"
        if style == "hinglish":
            return "Safety alert: Khuli/sparking bijli wire se door rahein. Turant madad ke liye 1912 (Electricity Fault) ya 112 par call karein."
        return "Safety advisory: Stay clear of exposed or sparking electrical lines. For immediate response, call 1912 (Electricity Fault Helpline) or 112."
    if category_id == "C017":
        if style == "mr":
            return "तातडीची मदत: तुम्ही तात्काळ धोक्यात असल्यास महिला हेल्पलाइन 181 किंवा आपत्कालीन 112 वर संपर्क साधा."
        if style == "hi":
            return "तत्काल सहायता: यदि आप अभी खतरे में हैं, तो तुरंत महिला हेल्पलाइन 181 या आपातकालीन 112 पर कॉल करें।"
        if style == "hinglish":
            return "Immediate help: Agar aap abhi khatre mein hain, toh turant Women Helpline 181 ya Emergency 112 par call karein."
        return "Immediate safety guidance: If someone is in immediate danger, please call Women Helpline 181 or Emergency 112 right away."
    if category_id == "C018":
        if style == "mr":
            return "तातडीची मदत: मुलांच्या तात्काळ संरक्षणासाठी चाइल्डलाइन 1098 किंवा आपत्कालीन 112 वर कॉल करा."
        if style == "hi":
            return "तत्काल सहायता: बच्चे की सुरक्षा के लिए तुरंत चाइल्डलाइन 1098 या आपातकालीन 112 पर कॉल करें।"
        if style == "hinglish":
            return "Immediate help: Child safety emergency ke liye turant Childline 1098 ya 112 par call karein."
        return "Immediate safety guidance: For urgent child protection help, call Childline 1098 or Emergency 112 immediately."
    if category_id == "C026":
        if style == "mr":
            return "तातडीचा इशारा: तात्काळ जीवित किंवा सार्वजनिक धोका असल्यास पोलिस/आपत्कालीन 112 वर कॉल करा."
        if style == "hi":
            return "आपातकालीन चेतावनी: यदि कोई तात्कालिक सुरक्षा खतरा है, तो कृपया तुरंत 112 पर कॉल करें।"
        if style == "hinglish":
            return "Safety alert: Agar immediate threat hai toh turant Police/Emergency 112 par call karein."
        return "Immediate safety guidance: If there is an active threat to life or public safety, call Emergency 112 immediately."
    if category_id == "C027":
        if style == "mr":
            return "आपत्कालीन सूचना: पूर किंवा वादळामुळे तात्काळ धोका असल्यास जिल्हा आपत्ती नियंत्रण 1077 किंवा 112 वर संपर्क साधा."
        if style == "hi":
            return "आपातकालीन सूचना: बाढ़ या तूफान से तत्काल खतरा होने पर जिला आपदा नियंत्रण 1077 या 112 पर संपर्क करें।"
        return "Disaster advisory: If flooding poses an immediate life risk, call District Disaster Control 1077 or Emergency 112."
    if category_id == "C030":
        if style == "mr":
            return "वैद्यकीय आपत्कालीन स्थिती असल्यास रुग्णवाहिकेसाठी 108 वर कॉल करा."
        if style == "hi":
            return "यदि तत्काल चिकित्सा आपातकाल है, तो एम्बुलेंस के लिए 108 पर कॉल करें।"
        return "Medical advisory: For an immediate medical emergency, please call Ambulance 108."
    return None


def localized_image_only_prompt(style: ResponseStyle) -> str:
    if style == "mr":
        return "तुमचा फोटो पुराव्यासाठी जोडला आहे. मी फोटोमधील तपशील स्वतः वाचू शकत नाही—कृपया समस्या काय आहे आणि तालुका/परिसर कोणता आहे ते लिहा किंवा बोला."
    if style == "hi":
        return "आपकी फोटो साक्ष्य के रूप में जोड़ दी गई है। मैं फोटो से अपने आप विवरण नहीं पढ़ सकता—कृपया समस्या बताएं और तालुका/क्षेत्र का नाम लिखें।"
    if style == "hinglish":
        return "Aapki photo evidence ke roop mein attach ho gayi hai. Main photo se details read nahi kar sakta—kripya problem kya hai aur taluka/area batayein."
    return "I have attached your photo as evidence for the officer. I cannot read details from images automatically—please describe the civic issue and share the taluka/locality."


def localized_cancel(style: ResponseStyle) -> str:
    if style == "mr":
        return "ठीक आहे, तुमची चालू तक्रार रद्द केली आहे. नवीन तक्रार नोंदवायची असल्यास कधीही सांगा."
    if style == "marathi_roman":
        return "Thik ahe, tumchi chalu takrar radda keli ahe. Navin takrar nondavaychi aslyas kadhihi sanga."
    if style == "hi":
        return "ठीक है, आपकी चल रही शिकायत रद्द कर दी गई है। यदि आप नई शिकायत दर्ज करना चाहते हैं, तो कृपया बताएं।"
    if style == "hinglish":
        return "Theek hai, aapki current complaint draft cancel kar di gayi hai. Nayi complaint file karni ho toh batayein."
    return "Okay, your current complaint draft has been cancelled and was not submitted. Feel free to start a new report anytime."


def localized_out_of_scope(style: ResponseStyle) -> str:
    if style == "mr":
        return (
            "मी फक्त जिल्हा तक्रार निवारण सहाय्यक आहे. मी सामान्य गप्पा, कोडिंग किंवा इतर प्रश्नांची उत्तरे देऊ शकत नाही. "
            "कृपया तुमची नागरी तक्रार सांगा किंवा ट्रॅकिंग कोड (उदा. GRV-...) देऊन स्थिती तपासा."
        )
    if style == "marathi_roman":
        return (
            "Mi fakta jilha takrar nivaran sahayyak ahe. Mi itar gappa kiwa coding che uttar deu shakat nahi. "
            "Krupaya tumchi nagari takrar sanga kiwa GRV-... tracking code dya."
        )
    if style == "hi":
        return (
            "मैं केवल जिला शिकायत निवारण सहायक हूँ। मैं सामान्य चैट, कोडिंग या अन्य विषयों पर उत्तर नहीं दे सकता। "
            "कृपया अपनी नागरिक शिकायत बताएं या ट्रैकिंग कोड (जैसे GRV-...) देकर स्थिति जांचें।"
        )
    if style == "hinglish":
        return (
            "Main sirf SamadhanSetu District Grievance Assistant hoon — general chat ya coding queries answer nahi kar sakta. "
            "Kripya apni civic complaint batayein ya GRV-... tracking code bhejein."
        )
    return (
        "I am strictly the SamadhanSetu District Grievance Assistant and can only help file or track civic grievances. "
        "Please describe your complaint (with taluka/locality) or share a tracking code (e.g., GRV-...) to check status."
    )


def localized_edit_prompt(style: ResponseStyle) -> str:
    if style == "mr":
        return "ठीक आहे, ही तक्रार अजून सबमिट केलेली नाही. कृपया कोणता तपशील बदलायचा किंवा जोडायचा आहे ते सांगा."
    if style == "marathi_roman":
        return "Thik ahe, hi takrar ajun submit keleli nahi. Krupaya kay badal kiwa add karayche ahe te sanga."
    if style == "hi":
        return "ठीक है, यह शिकायत अभी सबमिट नहीं की गई है। कृपया बताएं कि आप क्या बदलना या जोड़ना चाहते हैं।"
    if style == "hinglish":
        return "Theek hai, ye complaint abhi submit nahi hui hai. Kripya batayein aap kya change ya add karna chahte hain."
    return "Okay, your complaint has not been submitted yet. What detail would you like to change or add?"


def localized_confirm_ack(style: ResponseStyle) -> str:
    if style == "mr":
        return "पुष्टी मिळाली. तुमची तक्रार आता सबमिट करून विभागाकडे पाठवत आहे..."
    if style == "marathi_roman":
        return "Pushti milali. Tumchi takrar ata submit karun vibhagakade pathavat ahe..."
    if style == "hi":
        return "पुष्टि मिल गई। आपकी शिकायत अब सबमिट करके संबंधित विभाग को भेजी जा रही है..."
    if style == "hinglish":
        return "Confirmation mil gaya. Aapki complaint ab submit karke department ko bheji ja rahi hai..."
    return "Confirmation received. Submitting your grievance to the backend now..."


def localized_confirmation(
    style: ResponseStyle,
    location_label: str | None,
    missing: list[str],
    issue_label: str | None = None,
    extra_issues: list[str] | None = None,
    evidence_status: str = "not_checked",
) -> str:
    loc = location_label or "aapke area"
    issue_txt = issue_label.strip() if issue_label and issue_label.strip() else None
    extra_list = [e.strip() for e in (extra_issues or []) if e and e.strip()]
    ask_photo = evidence_status == "not_checked"
    if style == "mr":
        what = f"'{issue_txt}' " if issue_txt else "ही "
        base = f"समजले, {loc} मधील {what}तक्रार नोंदवली आहे."
        if extra_list:
            base += f" (यासोबतच {', '.join(extra_list)} ही दुसरी समस्याही वेगळ्या तक्रारीसाठी जतन केली आहे.)"
        if missing:
            return base + " कृपया उर्वरित माहिती द्या."
        photo_hint = " फोटो असल्यास जोडू शकता (ऐच्छिक)." if ask_photo else ""
        return base + photo_hint + " कृपया खालील Grievance Review पॅनेलमध्ये सर्व तपशील तपासा आणि Confirm & Submit बटनावर क्लिक करून तक्रार सबमिट करा."
    if style == "marathi_roman":
        what = f"'{issue_txt}' " if issue_txt else "hi "
        base = f"Samajle, {loc} madhil {what}takrar nondavli ahe."
        if extra_list:
            base += f" (Yasobat {', '.join(extra_list)} hi dusri samasya hi veglya takrari sathi save keli ahe.)"
        if missing:
            return base + " Krupaya urvarit mahiti dya."
        photo_hint = " Photo aslyas attach karu shakta (optional)." if ask_photo else ""
        return base + photo_hint + " Krupaya khali Grievance Review panel madhe sarva details check kara ani Confirm & Submit button daba."
    if style == "hi":
        what = f"'{issue_txt}' की " if issue_txt else "यह "
        base = f"समझ गया, {loc} की {what}शिकायत नोट कर ली गई है।"
        if extra_list:
            base += f" (साथ ही {', '.join(extra_list)} की दूसरी शिकायत भी अलग टिकट के लिए सेव कर ली गई है।)"
        if missing:
            return base + " कृपया बाकी जानकारी बताएं।"
        photo_hint = " यदि आपके पास फोटो है तो जोड़ सकते हैं (वैकल्पिक)।" if ask_photo else ""
        return base + photo_hint + " कृपया नीचे Grievance Review पैनल में सभी विवरण जांचें और Confirm & Submit बटन दबाकर सबमिट करें।"
    if style == "hinglish":
        what = f"'{issue_txt}' ki " if issue_txt else "ye "
        base = f"Samajh gaya, {loc} ki {what}complaint maine note kar li hai."
        if extra_list:
            base += f" (Saath hi {', '.join(extra_list)} ki doosri problem bhi alag ticket ke liye note kar li hai.)"
        if missing:
            return base + " Kripya baaki detail batayein."
        photo_hint = " Agar photo ho toh attach kar sakte hain (optional)." if ask_photo else ""
        return base + photo_hint + " Kripya neeche Grievance Review panel mein saari details check karein aur Confirm & Submit button dabayein."
    loc_en = location_label or "your area"
    what_en = f"'{issue_txt}' " if issue_txt else "the "
    base = f"Understood, I have noted {what_en}issue at {loc_en}."
    if extra_list:
        base += f" (Your additional issue — {', '.join(extra_list)} — is also captured for a separate ticket.)"
    if missing:
        return base + " Please share the remaining details."
    photo_hint = " You can attach a photo if you have one (optional)." if ask_photo else ""
    return base + photo_hint + " Please review the details in the Grievance Review panel below and click Confirm & Submit."


def localized_clarify_question(
    style: ResponseStyle,
    missing: list[str],
    category_id: str | None = None,
    needs_nature: bool = False,
    needs_duration: bool = False,
    ack_prefix: str = "",
    needs_problem_desc: bool = False,
    taluka_hint: str | None = None,
    primary_label: str | None = None,
    extra_issues: list[str] | None = None,
) -> str:
    need_taluka = any("taluka" in f.lower() for f in missing)
    need_locality = any("locality" in f.lower() for f in missing)
    extra_list = [e.strip() for e in (extra_issues or []) if e and e.strip()]
    multi_prefix = ""
    if extra_list and not ack_prefix.strip():
        p_txt = (primary_label or "primary issue").strip()
        e_txt = ", ".join(extra_list)
        if style == "mr":
            multi_prefix = f"समजले, तुमच्या दोन्ही समस्या ({p_txt} आणि {e_txt}) लक्षात घेतल्या आहेत."
        elif style == "marathi_roman":
            multi_prefix = f"Samajle, tumchya donhi samasya ({p_txt} ani {e_txt}) lakshat ghetlya ahet."
        elif style == "hi":
            multi_prefix = f"समझ गया, आपकी दोनों समस्याएँ ({p_txt} और {e_txt}) नोट कर ली गई हैं।"
        elif style == "hinglish":
            multi_prefix = f"Samajh gaya, aapki dono problems ({p_txt} aur {e_txt}) note kar li hain."
        else:
            multi_prefix = f"Got it — I have noted both issues ({p_txt} and {e_txt})."
    effective_prefix = ack_prefix.strip() or multi_prefix
    prefix = f"{effective_prefix} " if effective_prefix else ""
    if style == "mr":
        if needs_problem_desc:
            return prefix + "नेमकी काय समस्या येत आहे (उदा. रस्ता, पाणी, कचरा, वीज किंवा गटार) आणि ती कोणत्या भागात आहे ते सांगाल का?"
        if needs_nature and category_id in {"C003", "C004", "C005"}:
            return prefix + "पाणी पुरवठा पूर्णपणे बंद आहे, अनियमित आहे, कमी दाबाने येतोय, गढूळ आहे, की पाइपलाइन गळती आहे?"
        if needs_duration:
            return prefix + "ही समस्या किती दिवसांपासून सुरू आहे?"
        if need_taluka and need_locality:
            return prefix + "ही समस्या नेमकी कोणत्या भागात/परिसरात आणि शहरात/तालुक्यात आहे?"
        if need_locality:
            city_txt = f"{taluka_hint} मध्ये " if taluka_hint else ""
            return prefix + f"{city_txt}नेमका कोणता परिसर, रस्ता किंवा गल्ली आहे ते सांगाल का?"
        if need_taluka:
            return prefix + "ही समस्या नेमक्या कोणत्या शहर/भागात किंवा तालुक्यात आहे?"
        return prefix + "कृपया समस्येबद्दल थोडा अधिक तपशील सांगाल का?"
    if style == "marathi_roman":
        if needs_problem_desc:
            return prefix + "Nemki kay samasya ahe (jaise rasta, paani, kachra, light) ani ti kontya bhagat ahe te sangal ka?"
        if needs_nature and category_id in {"C003", "C004", "C005"}:
            return prefix + "Paani puravtha purnapane band ahe, aniyamit ahe, kami dabane yetoy, gadhul ahe, ki leakage ahe?"
        if needs_duration:
            return prefix + "Hi samasya kiti divsanpasun chalu ahe?"
        if need_taluka and need_locality:
            return prefix + "Hi samasya nemki kontya parisar/bhagat ani talukyat ahe?"
        if need_locality:
            return prefix + "Nemka parisar, rasta kiwa javalcha landmark sangal ka?"
        if need_taluka:
            return prefix + "Hi samasya kontya shahar/talukyatil ahe?"
        return prefix + "Krupaya samasyebaddal thoda adhik tapshil sanga."
    if style == "hi":
        if needs_problem_desc:
            return prefix + "बताइए कि आपके क्षेत्र में किस तरह की समस्या आ रही है (जैसे सड़क, पानी, कचरा, बिजली या नाली) और यह किस इलाके में है?"
        if needs_nature and category_id in {"C003", "C004", "C005"}:
            return prefix + "पानी की समस्या किस प्रकार की है—सप्लाई पूरी तरह बंद है, अनियमित है, कम दबाव है, गंदा पानी आ रहा है, या पाइपलाइन लीकेज है?"
        if needs_duration:
            return prefix + "यह समस्या कितने दिनों से चल रही है?"
        if need_taluka and need_locality:
            return prefix + "यह समस्या किस क्षेत्र/मोहल्ले और शहर/तालुका में है?"
        if need_locality:
            city_txt = f"{taluka_hint} में " if taluka_hint else ""
            return prefix + f"{city_txt}किस exact इलाके, मोहल्ले या सड़क पर यह समस्या है?"
        if need_taluka:
            return prefix + "यह शिकायत किस क्षेत्र या तालुका से संबंधित है?"
        return prefix + "कृपया अपनी समस्या के बारे में थोड़ा और विवरण बताएं।"
    if style == "hinglish":
        if needs_problem_desc:
            return prefix + "Batayein aapki gali/area mein kya problem aa rahi hai (jaise road, paani, kachra, bijli ya naali) — aur kis area mein hai ye bhi bata dein."
        if needs_nature and category_id in {"C003", "C004", "C005"}:
            return prefix + "Paani ki problem exact kya hai—supply poori tarah band hai, irregular hai, kam pressure hai, ganda paani aa raha hai, ya pipe leakage hai?"
        if needs_duration:
            return prefix + "Ye problem kitne dinon se chal rahi hai?"
        if need_taluka and need_locality:
            return prefix + "Ye problem kis exact area/gali aur city/taluka mein hai?"
        if need_locality:
            city_txt = f"{taluka_hint} mein " if taluka_hint else ""
            return prefix + f"{city_txt}kis exact area, road, ya gali mein ye dikkat aa rahi hai?"
        if need_taluka:
            return prefix + "Ye complaint kis area ya taluka ki hai?"
        return prefix + "Kripya apni problem ke baare mein thoda aur detail batayein."
    if needs_problem_desc:
        return prefix + "Could you tell me what specific issue you are facing (such as water supply, road, garbage, drainage, or electricity) and which area it is in?"
    if needs_nature and category_id in {"C003", "C004", "C005"}:
        return prefix + "What is the exact water issue—complete stoppage, irregular supply, low pressure, dirty/contaminated water, or pipeline leakage?"
    if needs_duration:
        return prefix + "How long has this issue been ongoing?"
    if need_taluka and need_locality:
        return prefix + "Which locality/area and city/taluka is this issue in?"
    if need_locality:
        city_txt = f"in {taluka_hint} " if taluka_hint else ""
        return prefix + f"Which exact street, colony, or area {city_txt}is this issue in?"
    if need_taluka:
        return prefix + "Which area or taluka is this complaint from?"
    return prefix + "Could you share a bit more detail about the issue?"


def format_structured_summary(ext: IntakeExtraction, style: ResponseStyle) -> str:
    if (
        ext.citizen_provided_location
        and ext.broad_location_locality
        and ext.broad_location_locality.lower() in ext.citizen_provided_location.lower()
    ):
        loc = ext.citizen_provided_location
    elif (
        ext.broad_location_locality
        and ext.broad_location_taluka
        and ext.broad_location_taluka != "Unspecified"
    ):
        loc = (
            ext.broad_location_locality
            if ext.broad_location_taluka.lower() in ext.broad_location_locality.lower()
            else f"{ext.broad_location_locality}, {ext.broad_location_taluka}"
        )
    else:
        loc = ext.citizen_provided_location or ext.broad_location_locality or ext.broad_location_taluka or "Not specified"
    evidence_label = (
        "Attached"
        if ext.evidence_status == "attached"
        else ("Not provided" if ext.evidence_status == "unavailable" else "Optional (not provided)")
    )
    extra_summary_lines = ""
    if ext.additional_issue_records:
        extra_items = "; ".join(
            f"{rec.category_name} ({rec.subcategory})" for rec in ext.additional_issue_records
        )
        if style == "mr":
            extra_summary_lines = f"\nइतर नोंदवलेल्या समस्या: {extra_items}"
        elif style == "marathi_roman":
            extra_summary_lines = f"\nItar nondavlelya samasya: {extra_items}"
        elif style == "hi":
            extra_summary_lines = f"\nअन्य दर्ज समस्याएं: {extra_items}"
        elif style == "hinglish":
            extra_summary_lines = f"\nExtra detected issue(s): {extra_items}"
        else:
            extra_summary_lines = f"\nAdditional issue(s): {extra_items}"
    issue_detail = (
        _WATER_SUBTYPE_LABELS[ext.issue_subtype][1]
        if ext.issue_subtype and ext.issue_subtype in _WATER_SUBTYPE_LABELS
        else (
            "Incomplete / under-construction road access issue"
            if ext.issue_subtype == "under_construction_road"
            else ext.suggested_subcategory
        )
    )
    lines = [
        f"Category: {ext.suggested_category_name}",
        f"Issue: {issue_detail}",
        f"Location: {loc}",
    ]
    if ext.duration_text:
        lines.append(f"Duration: {ext.duration_text}")
    if ext.affected_scope or ext.affected_households:
        lines.append(f"Impact: {ext.affected_scope or ext.affected_households}")
    if ext.nearby_landmark:
        lines.append(f"Landmark: {ext.nearby_landmark}")
    lines.append(f"Evidence: {evidence_label}")
    body = "\n".join(lines) + extra_summary_lines

    if style == "mr":
        return f"तक्रारीचा सारांश:\n{body}\n\nकृपया तपशील तपासा—काही बदल असल्यास सांगा, किंवा पुढे सबमिट करा."
    if style == "marathi_roman":
        return f"Takraricha summary:\n{body}\n\nKrupaya tapshil tapasa ani badal naslyas submit kara."
    if style == "hi":
        return f"आपकी शिकायत का विवरण:\n{body}\n\nकृपया विवरण जांचें—कोई बदलाव हो तो बताएं, वरना सबमिट करें।"
    if style == "hinglish":
        return f"Complaint summary:\n{body}\n\nKripya details check karein—agar kuch badalna ho toh batayein, warna aap submit kar sakte hain."
    return f"Complaint Summary:\n{body}\n\nPlease review these details—let me know if you want to edit anything, or go ahead and submit."


def craft_formal_description(
    *,
    cat_id: str,
    sub_label: str,
    issue_subtype: str | None,
    citizen_location: str | None,
    locality: str | None,
    taluka: str | None,
    duration_text: str | None,
    affected_scope: str | None,
    raw_fallback: str,
) -> str:
    """Synthesize a clean, factual official complaint description without inventing facts or keeping chat noise."""
    subtype_clauses: dict[str, str] = {
        "complete_water_outage": "Water supply has been completely stopped",
        "irregular_water_supply": "Water supply has been irregular",
        "low_water_pressure": "Water supply is arriving at very low pressure",
        "dirty_water": "Dirty or contaminated water is being supplied",
        "water_leakage": "Water pipeline leakage has been reported",
        "pipeline_damage": "A damaged water pipeline has been reported",
        "under_construction_road": "Road construction is incomplete, causing difficulty for commuters",
    }
    base = subtype_clauses.get(issue_subtype or "")
    if not base:
        if cat_id == "C001":
            base = "Road damage or potholes have been reported"
        elif cat_id in {"C003", "C004", "C005"}:
            base = f"{sub_label} has been reported"
        elif cat_id == "C028" and raw_fallback.strip():
            base = re.sub(r"\s+", " ", raw_fallback.strip().splitlines()[-1])[:200]
        else:
            base = f"{sub_label} has been reported"

    if locality and taluka and taluka != "Unspecified":
        loc_clause = f" in the {locality} area of {taluka}"
    elif citizen_location and citizen_location != "Unspecified":
        loc_clause = f" in {citizen_location}"
    elif taluka and taluka != "Unspecified":
        loc_clause = f" in {taluka}"
    else:
        loc_clause = ""

    dur_clause = f" for the past {duration_text}" if duration_text else ""
    impact_clause = (
        f", affecting {affected_scope[0].lower() + affected_scope[1:] if affected_scope else ''}"
        if affected_scope and affected_scope.lower() != "not specified"
        else ""
    )
    crafted = f"{base}{loc_clause}{dur_clause}{impact_clause}."
    return redact_pii_text(re.sub(r"\s{2,}", " ", crafted).strip())


# ==============================================================================
# Offline Keyword / Heuristic Extractors (NEVER called on live Groq path)
# ==============================================================================

def _marker_is_negated(lower_src: str, marker: str) -> bool:
    idx = lower_src.find(marker)
    if idx == -1:
        return False
    before = re.split(r"[,;.]", lower_src[max(0, idx - 24) : idx])[-1].strip()
    return bool(re.search(r"\b(?:not|not\s+a|not\s+an|not\s+just|instead\s+of|nahi|नाही|नहीं)$", before))


def _classify_water_subtype(text: str) -> tuple[str, str, str] | None:
    lower = (text or "").lower()
    if re.search(
        r"\b(?:pur[iy]+|poor[iy]+|ekdum|bilkul|kahipe\s+bhi)\b.*\b(?:band+|na?h?i\s+a+\s*rah|aa\s+na?i\s+rah|nahi\s+aa)\b"
        r"|\b(?:aa|a)\s+na?i\s+rah\w*.*\b(?:kahipe\s+bhi|pur[iy]+|bilkul)\b",
        lower,
    ) and not re.search(r"\bnot\s+(?:completely|poori|puri|band)\b", lower):
        cid, label = _WATER_SUBTYPE_LABELS["complete_water_outage"]
        return cid, "complete_water_outage", label

    checks: list[tuple[tuple[str, ...], str]] = [
        (("dirty", "contaminated", "muddy", "foul smell", "smelly", "polluted", "ganda", "gandagi", "गढूळ", "दूषित", "गंदा पानी", "गंदा"), "dirty_water"),
        (("pipeline damage", "damaged pipeline", "damaged pipe", "broken pipe", "burst pipe", "pipe burst", "pipe tut", "फुटलेली पाइपलाइन", "पाईप फुटला", "पाइप टूटी"), "pipeline_damage"),
        (("water leak", "leakage", "leackage", "leakag", "leack", "leaking", "overflowing", "wasting water", "गळती", "लीक", "लिक"), "water_leakage"),
        (("complete water supply outage", "complete water outage", "complete outage", "completely stopped", "no water is coming", "no water coming", "no water at all", "zero water", "total outage", "water stopped", "supply stopped", "completely dry", "not coming at all", "poori tarah band", "puri tarah band", "ekdum band", "bilkul pani nahi", "pani band", "पाणी बंद", "पूर्णपणे बंद", "पाणी येत नाही", "नळाला पाणी नाही", "पूरी तरह बंद", "पूरी तरह से बंद", "पानी बंद", "पानी नहीं आ रहा", "पानी नहीं आ रही"), "complete_water_outage"),
        (("low water pressure", "low pressure", "weak water pressure", "low supply pressure", "very little water", "slow trickle", "weak flow", "trickling", "kam pressure", "dhima pani", "कमी दाब", "कमी दाबाने", "थोडे पाणी", "कम दबाव"), "low_water_pressure"),
        (("irregular water supply", "irregular", "alternate day", "no fixed time", "sometimes comes", "once in", "twice a week", "aniyamit", "अनियमित", "कधी कधी"), "irregular_water_supply"),
    ]
    for markers, subtype in checks:
        for m in markers:
            if m in lower and not _marker_is_negated(lower, m):
                cid, label = _WATER_SUBTYPE_LABELS[subtype]
                return cid, subtype, label
    return None


def _extract_duration(text: str) -> str | None:
    src = (text or "").strip()
    m = re.search(
        r"\b(?:for|from|since|past|last|pichle|lagbhag)?\s*(\d+)\s*(day|days|week|weeks|month|months|hour|hours|din|dino|hafte|mahine|तास|दिवस|आठवडे|महिने|दिन|सप्ताह|महीने)\b",
        src,
        re.IGNORECASE,
    )
    if m:
        num = m.group(1)
        unit_raw = m.group(2).lower()
        unit_map = {
            "day": "day", "days": "days", "din": "days", "dino": "days", "दिवस": "days", "दिन": "days",
            "week": "week", "weeks": "weeks", "hafte": "weeks", "आठवडे": "weeks", "सप्ताह": "weeks",
            "month": "month", "months": "months", "mahine": "months", "महिने": "months", "महीने": "months",
            "hour": "hour", "hours": "hours", "तास": "hours",
        }
        unit = unit_map.get(unit_raw, unit_raw)
        if num == "1" and unit.endswith("s"):
            unit = unit[:-1]
        return f"{num} {unit}"
    for phrase in ("since yesterday", "since morning", "since last night", "kal se", "कालपासून", "कल से"):
        if phrase in src.lower() or phrase in src:
            return phrase
    return None


def _extract_affected_scope(text: str) -> str | None:
    src = (text or "").strip()
    m = re.search(
        r"\b((?:around|about|approx(?:imately)?|nearly|almost|over|more than)?\s*\d+\s*(?:families|households|homes|houses|residents|people|ghar|parivar|kutumb|कुटुंब|घरे|परिवार))\b",
        src,
        re.IGNORECASE,
    )
    if m:
        val = re.sub(r"\s+", " ", m.group(1)).strip()
        val = re.sub(r"^(?:around|about|approx\.?)\s+", "Approximately ", val, flags=re.IGNORECASE)
        return val[0].upper() + val[1:] if val else None
    for marker, normalized in (
        ("entire street", "Entire street"),
        ("whole street", "Entire street"),
        ("entire colony", "Entire colony"),
        ("whole colony", "Entire colony"),
        ("entire area", "Entire area"),
        ("whole ward", "Entire ward"),
        ("full ward", "Entire ward"),
        ("puri gali", "Entire street"),
        ("संपूर्ण रस्ता", "Entire street"),
        ("aas pass", "Nearby households"),
        ("aas paas", "Nearby households"),
        ("aas-paas", "Nearby households"),
        ("aaspas", "Nearby households"),
    ):
        if marker in src.lower() or marker in src:
            return normalized
    if re.search(r"\ba+s[\s-]*pa+s+\b", src, re.IGNORECASE):
        return "Nearby households"
    return None


def _extract_citizen_location(text: str, taluka: str | None, *, taluka_in_text: bool = True) -> tuple[str | None, str | None]:
    src = re.sub(r"\s+", " ", (text or "").strip())
    if not src:
        return None, None
    loc_markers = (
        r"(?:nanded\s+)?airport\s+road(?:\s*,?\s*(?:nanded\s+)?sangvi)?",
        r"(?:(?!in\b|at\b|near\b|from\b|on\b|nanded\b)[a-z]+\s+){1,2}(?:nagar|nager|colony|chowk|wadi|pura|peth)\s*,?\s*(?:sangvi|cidco|hudco|taroda|itwara|shivaji\s+nagar)",
        r"sangvi(?:\s*,?\s*(?:nanded\s+)?airport\s+road)?",
        r"bus\s+stand",
        r"college\s+road",
        r"main\s+road",
        r"station\s+road",
        r"vazira?bad|wajirabad|वजिराबाद",
        r"cidco|hudco|taroda|nanded\s+waghala|hingoli\s+gate|itwara|shivaji\s+nagar",
    )
    found_parts: list[str] = []
    exact_full_phrase: str | None = None
    for pat in loc_markers:
        m = re.search(pat, src, re.IGNORECASE)
        if m:
            piece = m.group(0).strip(" ,.")
            if exact_full_phrase is None and taluka and taluka.lower() in piece.lower():
                exact_full_phrase = piece.title() if piece.isascii() else piece
            piece_l = piece.lower()
            if not any(piece_l in p.lower() or p.lower() in piece_l for p in found_parts):
                found_parts.append(piece.title() if piece.isascii() else piece)

    if not found_parts:
        m_loc = re.search(
            r"\b(?:in|at|near|from)\s+([A-Za-z0-9][A-Za-z0-9\s,.-]{2,48}?)(?=\s+(?:water|pani|paani|road|pothole|street|drain|garbage|electricity|power|issue|problem|is|ki|kii|ke|mein|me|for|since|from)\b|[.!?]|$)",
            src,
            re.IGNORECASE,
        )
        non_place_words = {
            "all", "any", "this", "that", "it", "here", "there", "present", "now",
            "first", "last", "least", "most", "time", "night", "morning", "home", "tap",
            "my city", "city", "town", "village", "my area", "the city",
        }
        if m_loc:
            candidate = m_loc.group(1).strip(" ,.-")
            if (
                candidate.lower() not in non_place_words
                and not (taluka and candidate.lower() == taluka.lower())
                and not re.fullmatch(
                    r"\d+\s*(?:day|days|din|dino|week|weeks|month|months|hour|hours|hafte|mahine)",
                    candidate,
                    re.IGNORECASE,
                )
            ):
                found_parts.append(candidate)

    locality: str | None = None
    if found_parts:
        locality = ", ".join(found_parts)
        if taluka:
            loc_clean = re.sub(rf"\b{re.escape(taluka)}\b", "", locality, flags=re.IGNORECASE).strip(" ,.-")
            locality = loc_clean or locality

    if exact_full_phrase:
        if taluka:
            tal_pat = re.escape(taluka)
            cleaned_phrase = re.sub(
                rf"^({tal_pat}\b.*?)\s+{tal_pat}\s+(?=\S)",
                r"\1, ",
                exact_full_phrase,
                flags=re.IGNORECASE,
            )
            citizen_loc = re.sub(r"\s{2,}", " ", cleaned_phrase).strip(" ,.")
        else:
            citizen_loc = exact_full_phrase
    elif locality and taluka and taluka != "Unspecified":
        citizen_loc = locality if taluka.lower() in locality.lower() else f"{locality}, {taluka}"
    elif locality:
        citizen_loc = locality
    elif taluka_in_text and taluka and taluka != "Unspecified":
        citizen_loc = taluka
    else:
        citizen_loc = None
    return citizen_loc, locality


def _detect_response_style(
    text: str,
    language_hint: str | None = None,
    language_mode: str = "auto",
    previous_style: ResponseStyle | None = None,
) -> ResponseStyle:
    if language_mode == "locked" and language_hint in ("en", "hi", "mr"):
        return language_hint  # type: ignore[return-value]

    if any("\u0900" <= ch <= "\u097f" for ch in text):
        marathi_markers = (
            "आहे", "आहेत", "नाही", "येथे", "माझी", "पाणी", "खूप", "कृपया", "पासून", "रस्त्यावर", "खड्डे", "तक्रार",
        )
        if any(m in text for m in marathi_markers):
            return "mr"
        return "hi"

    lower = (text or "").lower()
    tokens = set(re.findall(r"[a-z]+", lower))
    marathi_roman_markers = {
        "ahe", "ahet", "aahe", "aahet", "mala", "mazya", "majhya", "madhe", "varti",
        "khadde", "khadee", "khade", "rastyavar", "rastya", "talukyatil", "krupaya", "majhi",
        "tumhi", "nako", "hoy", "khup", "aamba",
    }
    if tokens & marathi_roman_markers:
        return "marathi_roman"

    hinglish_markers = {
        "hai", "he", "nahi", "nai", "nahin", "kii", "ki", "se", "see", "din", "pani", "paani",
        "bijli", "sadak", "kya", "kab", "aaya", "aata", "hamare", "hamree", "hamri", "hamari",
        "mera", "meri", "haan", "haanji", "gali", "probelm", "bhot", "bahut", "sari", "saari",
        "bani", "abhii", "abhi", "tak", "kam", "kaam", "aane", "jane", "rahii", "rahi", "raha",
        "bro", "bhai", "yaar", "dikkat", "pareshani", "kitne", "ghar", "naam", "nam", "aapka",
    }
    if tokens & hinglish_markers:
        return "hinglish"

    english_sentence_markers = {
        "the", "there", "have", "received", "completely", "affecting", "please", "because",
        "which", "around", "currently", "facing", "issue", "stopped", "coming", "hello", "details",
    }
    if previous_style in ("hinglish", "marathi_roman", "hi", "mr") and not (tokens & english_sentence_markers):
        return previous_style

    if language_hint in ("en", "hi", "mr") and len(tokens) <= 2:
        return language_hint  # type: ignore[return-value]
    return "en"


def _extract_positive_and_negated_talukas(text: str, known_talukas: list[str] | None = None) -> tuple[list[str], list[str]]:
    lower = (text or "").lower()
    positives: list[str] = []
    negated: list[str] = []

    def _is_negated(match_start: int, match_end: int, src: str) -> bool:
        before = src[max(0, match_start - 20) : match_start]
        before_clause = re.split(r"[,;.]", before)[-1].strip().lower()
        after_clause = re.split(r"[,;.]", src[match_end : min(len(src), match_end + 20)])[0].strip().lower()
        neg_before = ("not", "no", "instead of", "nahi", "नहीं", "नाही")
        neg_after = ("nahi", "not", "नाही", "नहीं")
        return any(before_clause == p or before_clause.endswith(f" {p}") for p in neg_before) or any(
            after_clause == p or after_clause.startswith(f"{p} ") for p in neg_after
        )

    for token, canonical in _DEVANAGARI_TALUKAS.items():
        idx = text.find(token)
        if idx != -1:
            if _is_negated(idx, idx + len(token), text):
                if canonical not in negated:
                    negated.append(canonical)
            elif canonical not in positives:
                positives.append(canonical)

    for taluka in (known_talukas or KNOWN_TALUKAS):
        m = re.search(rf"\b{re.escape(taluka.lower())}\b", lower)
        if m:
            if _is_negated(m.start(), m.end(), lower):
                if taluka not in negated:
                    negated.append(taluka)
            elif taluka not in positives:
                positives.append(taluka)
    return positives, negated


def _detect_multiple_issues(
    text: str,
    categories: list[CategoryPolicyRecord],
    primary_cat_id: str,
) -> list[str]:
    lower = (text or "").lower()
    cat_map = {c.category_id: c for c in categories}
    found: list[str] = []
    has_connector = any(c in lower for c in (" and ", " also ", " aur ", " आणि ", ",", ";"))
    if not has_connector:
        return found
    for keywords, cid in _KEYWORD_FALLBACK_MAP:
        if cid == primary_cat_id or cid == "C028":
            continue
        if cid == "C004" and primary_cat_id in {"C003", "C005"}:
            continue
        if cid == "C001" and "airport road" in lower and "pothole" not in lower and "damaged" not in lower:
            continue
        if any(k in lower or k in text for k in keywords):
            cat = cat_map.get(cid)
            label = f"{cat.category} ({cat.subcategory})" if cat else cid
            if label not in found:
                found.append(label)
    return found[:3]


def _is_impact_declined(text: str) -> bool:
    lower = (text or "").strip().lower()
    return any(
        p in lower or p in text
        for p in (
            "don't know how many", "dont know how many", "not sure how many", "no idea how many",
            "kitne ghar nahi pata", "kitne log nahi pata", "pata nahi kitne", "skip impact",
            "माहिती नाही किती", "किती कुटुंब माहित नाही",
        )
    )


def _is_rejection_with_correction(text: str) -> bool:
    src = (text or "").strip()
    if not re.match(r"^\s*(?:no|nope|nahi|nahin|na|not\s+correct|wrong|incorrect|नहीं|नाही)\b", src, re.IGNORECASE):
        return False
    tokens = re.sub(r"[^\w\s\u0900-\u097f]", " ", src.lower()).split()
    return len(tokens) > 5


def _is_greeting(text: str) -> bool:
    cleaned = re.sub(r"[^\w\s\u0900-\u097f]", " ", (text or "").strip().lower())
    tokens = cleaned.split()
    if not tokens or len(tokens) > 4:
        return False
    greetings = {
        "hi", "hii", "hiii", "hello", "helo", "hey", "bro", "bhai", "sir", "madam",
        "namaste", "namaskar", "नमस्ते", "नमस्कार", "good", "morning", "evening", "afternoon",
    }
    has_greet_core = bool(set(tokens) & {"hi", "hii", "hiii", "hello", "helo", "hey", "namaste", "namaskar", "नमस्ते", "नमस्कार", "morning", "evening", "afternoon"})
    return has_greet_core and all(t in greetings for t in tokens)


def _localized_greeting_reply(style: ResponseStyle, has_prev: bool, prev: IntakeExtraction | None) -> str:
    if style in ("hinglish", "hi"):
        if has_prev and prev and prev.clarifying_question:
            return f"Hey! Namaste. Aapki complaint continue karte hain: {prev.clarifying_question}"
        return "Hey! Namaste. Main SamadhanSetu Grievance Assistant hoon — batayein aapko kis samasya ki shikayat darj karni hai aur ye kis area mein hai?"
    if style in ("mr", "marathi_roman"):
        if has_prev and prev and prev.clarifying_question:
            return f"नमस्कार! तुमची तक्रार पुढे नोंदवूया: {prev.clarifying_question}"
        return "नमस्कार! मी SamadhanSetu जिल्हा तक्रार सहाय्यक आहे — कृपया तुमची नागरी तक्रार आणि परिसर सांगा."
    if has_prev and prev and prev.clarifying_question:
        return f"Hello! Let's continue with your complaint: {prev.clarifying_question}"
    return "Hello! I am the SamadhanSetu Grievance Assistant. Please tell me what civic issue you want to report and the area/taluka."


def _is_assistant_identity_query(text: str) -> bool:
    lower = (text or "").strip().lower()
    return any(
        p in lower or p in text
        for p in (
            "aapka nam", "aapka naam", "apka nam", "apka naam", "tumhara naam", "tumhara nam",
            "tera naam", "what is your name", "whats your name", "what's your name",
            "who are you", "kaun ho", "tum kaun", "आपका नाम", "तुम्हारा नाम", "तुमचे नाव",
        )
    )


def _localized_identity_reply(style: ResponseStyle, has_prev: bool, prev: IntakeExtraction | None) -> str:
    if style in ("hinglish", "hi"):
        if has_prev and prev:
            loc = prev.citizen_provided_location or prev.broad_location_taluka or "your area"
            if prev.ready_to_submit:
                return (
                    f"Main SamadhanSetu District Grievance Assistant hoon. Aapki complaint "
                    f"({prev.suggested_category_name}, {loc}) neeche Grievance Review mein ready hai—aap check karke submit kar sakte hain."
                )
            return f"Main SamadhanSetu District Grievance Assistant hoon. Chaliye aapki complaint continue karte hain: {prev.clarifying_question or ''}".strip()
        return "Main SamadhanSetu District Grievance Assistant hoon. Kripya apni civic complaint (samasya aur area) batayein."
    if style in ("mr", "marathi_roman"):
        if has_prev and prev:
            return "मी SamadhanSetu जिल्हा तक्रार सहाय्यक आहे. तुमची तक्रार खाली Grievance Review मध्ये तयार आहे—तुम्ही तपासून सबमिट करू शकता."
        return "मी SamadhanSetu जिल्हा तक्रार सहाय्यक आहे. कृपया तुमची नागरी तक्रार सांगा."
    if has_prev and prev:
        if prev.ready_to_submit:
            return "I am the SamadhanSetu District Grievance Assistant. Your draft is ready in the Grievance Review panel below—you can review, edit, or submit it anytime."
        return f"I am the SamadhanSetu District Grievance Assistant. Let's continue with your complaint: {prev.clarifying_question or ''}".strip()
    return "I am the SamadhanSetu District Grievance Assistant. Please describe the civic issue and location you want to report."


def _is_photo_declined(text: str) -> bool:
    lower = (text or "").strip().lower()
    if re.search(r"\b(don'?t|do not|dont|no)\s+(have\s+)?(any\s+)?(photo|photos|image|images|pic|picture|pictures)\b", lower):
        return True
    if re.search(r"\b(without|no)\s+(photo|image|picture)\b", lower):
        return True
    return any(
        p in lower or p in text
        for p in ("photo nahi", "photo nhi", "photo nai", "pic nahi", "pic nai", "image nahi", "image nai", "फोटो नाही", "फोटो नहीं", "फोटो उपलब्ध नाही")
    )


def _localized_photo_declined(style: ResponseStyle, next_question: str | None, ready: bool) -> str:
    if style == "mr":
        base = "हरकत नाही. फोटो पुरावा ऐच्छिक आहे. आपण पुढे जाऊया."
        if next_question:
            return f"{base} {next_question}"
        return f"{base} तुमची तक्रार खाली Grievance Review मध्ये तयार आहे—तपासून सबमिट करा किंवा बदल असल्यास सांगा."
    if style == "marathi_roman":
        base = "Harkat nahi. Photo purava optional ahe. Pudhe jauya."
        if next_question:
            return f"{base} {next_question}"
        return f"{base} Tumchi takrar khali Grievance Review madhe ready ahe—tapasun submit kara."
    if style == "hi":
        base = "कोई बात नहीं। फोटो साक्ष्य वैकल्पिक है। आइए आगे बढ़ें।"
        if next_question:
            return f"{base} {next_question}"
        return f"{base} आपकी शिकायत नीचे Grievance Review में तैयार है—कृपया जांच कर सबमिट करें।"
    if style == "hinglish":
        base = "Theek hai. Photo evidence optional hai. Aage badhte hain."
        if next_question:
            return f"{base} {next_question}"
        return f"{base} Aapki complaint neeche Grievance Review mein ready hai—aap details check karke submit kar sakte hain, ya koi change ho toh batayein."
    base = "That's fine. Photo evidence is optional. Let's continue."
    if next_question:
        return f"{base} {next_question}"
    if ready:
        return f"{base} Your grievance draft is ready in the Grievance Review panel below—you can review, edit, or submit it now."
    return base


def _is_summary_request(text: str) -> bool:
    lower = (text or "").strip().lower()
    return any(
        p in lower or p in text
        for p in (
            "complete complaint details",
            "complete details",
            "full complaint details",
            "full details",
            "complaint summary",
            "show summary",
            "show details",
            "show complaint",
            "poori summary",
            "puri summary",
            "poori jankari",
            "complete info",
            "संपूर्ण तपशील",
            "संपूर्ण माहिती",
            "पूरा विवरण",
            "सारांश दिखाएं",
        )
    ) or lower in {"summary", "review", "preview"}


def _localized_subtype_ack_and_next(
    style: ResponseStyle,
    sub_label: str,
    issue_subtype: str | None,
    needs_duration: bool,
    ask_impact: bool,
    missing: list[str],
) -> str:
    detail_label = _WATER_SUBTYPE_LABELS[issue_subtype][1] if issue_subtype in _WATER_SUBTYPE_LABELS else sub_label
    if style == "mr":
        ack = "समजले, पाणी पुरवठा पूर्णपणे बंद आहे." if issue_subtype == "complete_water_outage" else f"समजले, {detail_label}."
        if missing:
            return localized_clarify_question(style, missing, ack_prefix=ack)
        if needs_duration:
            return f"{ack} ही समस्या किती दिवसांपासून सुरू आहे?"
        if ask_impact:
            return f"{ack} या समस्येचा किती कुटुंबांना किंवा कोणत्या भागाला फटका बसत आहे?"
        return f"{ack} तुमची तक्रार खाली Grievance Review मध्ये तयार आहे—कृपया तपासून सबमिट करा किंवा बदल असल्यास सांगा."
    if style == "hi":
        ack = "समझ गया, पानी की सप्लाई पूरी तरह बंद है।" if issue_subtype == "complete_water_outage" else f"समझ गया, {detail_label}।"
        if missing:
            return localized_clarify_question(style, missing, ack_prefix=ack)
        if needs_duration:
            return f"{ack} यह समस्या कितने दिनों से चल रही है?"
        if ask_impact:
            return f"{ack} इससे लगभग कितने परिवार या कौन सा क्षेत्र प्रभावित है?"
        return f"{ack} आपकी शिकायत नीचे Grievance Review में तैयार है—कृपया जांच कर सबमिट करें या बदलाव बताएं।"
    if style == "hinglish":
        ack = "Samajh gaya, paani ki supply poori tarah band hai." if issue_subtype == "complete_water_outage" else "Samajh gaya, paani ki problem note kar li hai."
        if missing:
            return localized_clarify_question(style, missing, ack_prefix=ack)
        if needs_duration:
            return f"{ack} Ye problem kitne dinon se chal rahi hai?"
        if ask_impact:
            return f"{ack} Isse lagbhag kitne parivar ya kaun sa area affected hai?"
        return f"{ack} Aapki complaint neeche Grievance Review mein ready hai—aap details check karke submit kar sakte hain, ya koi change ho toh batayein."
    if issue_subtype == "complete_water_outage":
        ack = "Understood. So this is a complete water outage, not low or irregular supply."
    else:
        ack = f"Understood. Recorded as {detail_label.lower()}."
    if missing:
        return localized_clarify_question(style, missing, ack_prefix=ack)
    if needs_duration:
        return f"{ack} How long has this issue been ongoing?"
    if ask_impact:
        return f"{ack} How many households or residents are affected?"
    return f"{ack} Your draft is ready in the Grievance Review panel below—feel free to review, edit, or submit it."


def _classify_confirmation_reply(text: str, known_talukas: list[str] | None = None) -> str | None:
    if _is_impact_declined(text) or _is_photo_declined(text) or _is_skip_clarification(text):
        return None
    cleaned = re.sub(r"[^\w\s\u0900-\u097f]", " ", (text or "").strip().lower())
    tokens = cleaned.split()
    if not tokens or len(tokens) > 5:
        return None
    civic_blockers = {"water", "paani", "pani", "paniii", "road", "pothole", "drain", "power", "garbage", "leak", "leackage", "band", "stopped", "taluka"}
    if set(tokens) & civic_blockers:
        return None
    if _extract_positive_and_negated_talukas(text, known_talukas=known_talukas)[0]:
        return None
    confirm_set = {
        "yes", "y", "yeah", "yep", "ok", "okay", "confirm", "submit", "proceed", "finalize",
        "ha", "haan", "haa", "haanji", "ho", "hoy", "हाँ", "हां", "हो", "होय", "सबमिट", "पुष्टी",
    }
    edit_set = {
        "no", "n", "nope", "nahi", "na", "nahin", "nako", "nakko", "edit", "change", "modify", "update",
        "नहीं", "नाही", "बदल", "सुधार",
    }
    natural_confirm_phrases = (
        "aage badho", "aage bado", "aage badh", "submit kar do", "submit kardo", "bhej do",
        "darj kar do", "register kar do", "theek hai bhej do", "thik hai bhej do",
        "go ahead", "please submit", "send it", "kar do", "kardo",
    )
    if any(p in cleaned for p in natural_confirm_phrases) and not (set(tokens) & edit_set):
        return "CONFIRM"
    if any(t in confirm_set for t in tokens):
        return "CONFIRM"
    if any(t in edit_set for t in tokens):
        return "EDIT"
    return None


def _is_skip_clarification(text: str) -> bool:
    lower = (text or "").strip().lower()
    skip_markers = (
        "skip", "don't know", "dont know", "not sure", "no idea", "pata nahi", "malum nahi",
        "mahiti nahi", "माहिती नाही", "पता नहीं", "माहीत नाही", "छोड़ो", "सोडा", "proceed anyway",
    )
    return any(m in lower or m in text for m in skip_markers)


def _needs_category_clarification(
    text: str,
    category_id: str,
    skipped: bool = False,
    issue_subtype: str | None = None,
) -> bool:
    if skipped or category_id not in {"C003", "C004", "C005"}:
        return False
    if issue_subtype in _WATER_SUBTYPE_LABELS:
        return False
    return _classify_water_subtype(text) is None


def _already_asked_water_nature(history: list, prev: IntakeExtraction | None) -> bool:
    if prev and prev.issue_subtype in _WATER_SUBTYPE_LABELS:
        return True
    recent_bot_msgs = [t.text.lower() for t in history[-4:] if t.role == "assistant"]
    if prev and prev.clarifying_question:
        recent_bot_msgs.append(prev.clarifying_question.lower())
    for msg in recent_bot_msgs:
        if (
            ("paani ki problem exact kya hai" in msg)
            or ("what is the exact water issue" in msg)
            or ("पानी की समस्या किस प्रकार की है" in msg)
            or ("पाणी पुरवठा पूर्णपणे बंद आहे" in msg)
            or ("complete stoppage" in msg and "low pressure" in msg)
            or ("bilkul band hai ya paani leak" in msg)
            or ("bilkul band hai ya kabhi kabhi" in msg)
        ):
            return True
    return False


def _is_cancel_intent(text: str) -> bool:
    lower = (text or "").strip().lower()
    if lower in {"cancel", "abort", "cancel it", "cancel please"}:
        return True
    if re.search(
        r"\b(cancel|abort|stop|drop)\s+(my|the|this|current|ongoing)?\s*(complaint|grievance|draft|report|filing)\b",
        lower,
    ):
        return True
    cancel_phrases = (
        "forget it", "never mind", "dont submit", "don't submit", "do not submit",
        "takrar radd", "shikayat radd", "रद्द करा", "रद्द करो", "कैंसल",
    )
    return any(p in lower or p in text for p in cancel_phrases)


def _is_unknown_location(text: str) -> bool:
    lower = (text or "").strip().lower()
    if re.search(r"(don'?t|do not|dont|not)\s+(know|sure)\s+(about\s+)?(the\s+|which\s+|my\s+)?(taluka|location|area|place)", lower):
        return True
    return any(
        p in lower or p in text
        for p in (
            "unknown taluka", "unknown location", "taluka nahi pata", "location nahi pata",
            "माहीत नाही तालुका", "तालुका माहित नाही", "ठिकाण माहित नाही",
        )
    )


def _is_obvious_off_topic(text: str) -> bool:
    lower = (text or "").lower()
    if any(p in lower for p in _OFF_TOPIC_PATTERNS):
        civic_hints = ("water", "road", "pothole", "drain", "power", "garbage", "complaint", "grievance", "तक्रार", "शिकायत", "पाणी", "रस्ता")
        if not any(h in lower for h in civic_hints):
            return True
    return False


def fallback_intake_extraction(
    raw_text: str,
    categories: list[CategoryPolicyRecord],
    language_hint: str | None = None,
    turn_number: int = 1,
    language_mode: str = "auto",
    previous_extraction: IntakeExtraction | None = None,
    has_image_attachment: bool = False,
    latest_text: str | None = None,
    known_talukas: list[str] | None = None,
    category_classifier: SemanticCategoryClassifier | None = None,
) -> IntakeExtraction:
    """Offline fallback extraction used ONLY when Groq LLM is unavailable or disabled."""
    active_cats = [c for c in categories if c.is_active] or list(categories)
    turn_input = latest_text if latest_text is not None else raw_text
    style = _detect_response_style(
        turn_input,
        language_hint=language_hint,
        language_mode=language_mode,
        previous_style=previous_extraction.response_style if previous_extraction else None,
    )
    lang = style_to_iso(style)
    valid_talukas = known_talukas or KNOWN_TALUKAS

    tracking_code = extract_tracking_code(turn_input) or extract_tracking_code(raw_text)
    if tracking_code and len(turn_input.strip()) < 90:
        cat = active_cats[0] if active_cats else None
        return IntakeExtraction(
            intent_scope="TRACK_GRIEVANCE",
            draft_stage="TRACKING",
            detected_language=lang,  # type: ignore[arg-type]
            response_style=style,
            original_text=raw_text,
            normalized_text_en=f"Track status request for {tracking_code}",
            ai_summary=f"Citizen requested status update for {tracking_code}.",
            suggested_category_id=cat.category_id if cat else "C028",
            suggested_category_name=cat.category if cat else "District Coordination",
            suggested_subcategory=cat.subcategory if cat else "Status inquiry",
            urgency="LOW",
            sentiment="CALM",
            confidence=0.95,
            missing_fields=[],
            confirmation_prompt_localized=f"Checking status for {tracking_code}.",
            assistant_reply_localized=f"Checking live status for {tracking_code}...",
            ready_to_submit=False,
            tracking_code_mentioned=tracking_code,
            used_fallback=True,
        )

    if _is_cancel_intent(turn_input):
        cat = active_cats[0] if active_cats else None
        cancel_msg = localized_cancel(style)
        return IntakeExtraction(
            intent_scope="CANCEL_GRIEVANCE",
            draft_stage="CANCELLED",
            detected_language=lang,  # type: ignore[arg-type]
            response_style=style,
            original_text=raw_text,
            normalized_text_en="Citizen cancelled the ongoing grievance draft.",
            ai_summary="Citizen cancelled draft before submission.",
            suggested_category_id=cat.category_id if cat else "C028",
            suggested_category_name=cat.category if cat else "District Coordination",
            suggested_subcategory=cat.subcategory if cat else "Cancelled draft",
            urgency="LOW",
            sentiment="CALM",
            confidence=0.0,
            missing_fields=[],
            confirmation_prompt_localized=cancel_msg,
            assistant_reply_localized=cancel_msg,
            ready_to_submit=False,
            used_fallback=True,
        )

    if _is_obvious_off_topic(turn_input):
        cat = active_cats[0] if active_cats else None
        boundary = localized_out_of_scope(style)
        return IntakeExtraction(
            intent_scope="OUT_OF_SCOPE",
            draft_stage="OUT_OF_SCOPE",
            detected_language=lang,  # type: ignore[arg-type]
            response_style=style,
            original_text=raw_text,
            normalized_text_en="Off-topic request declined by domain guardrail.",
            ai_summary="Off-topic query outside civic grievance scope.",
            suggested_category_id=cat.category_id if cat else "C028",
            suggested_category_name=cat.category if cat else "District Coordination",
            suggested_subcategory=cat.subcategory if cat else "Out of scope",
            urgency="LOW",
            sentiment="CALM",
            confidence=0.0,
            missing_fields=["grievance_details"],
            confirmation_prompt_localized=boundary,
            assistant_reply_localized=boundary,
            ready_to_submit=False,
            used_fallback=True,
        )

    if _is_greeting(turn_input):
        g_reply = _localized_greeting_reply(style, previous_extraction is not None, previous_extraction)
        if previous_extraction is not None:
            return previous_extraction.model_copy(
                update={
                    "intent_scope": "OUT_OF_SCOPE",
                    "draft_stage": "OUT_OF_SCOPE",
                    "response_style": style,
                    "detected_language": lang,
                    "assistant_reply_localized": g_reply,
                }
            )
        cat_f = active_cats[0] if active_cats else None
        return IntakeExtraction(
            intent_scope="OUT_OF_SCOPE",
            draft_stage="OUT_OF_SCOPE",
            detected_language=lang,  # type: ignore[arg-type]
            response_style=style,
            original_text=turn_input,
            normalized_text_en="Citizen greeting.",
            ai_summary="Citizen greeted assistant.",
            suggested_category_id=cat_f.category_id if cat_f else "C028",
            suggested_category_name=cat_f.category if cat_f else "District Coordination",
            suggested_subcategory=cat_f.subcategory if cat_f else "Greeting",
            urgency="LOW",
            sentiment="CALM",
            confidence=0.0,
            confirmation_prompt_localized=g_reply,
            assistant_reply_localized=g_reply,
            ready_to_submit=False,
            used_fallback=True,
        )

    if _is_assistant_identity_query(turn_input):
        id_reply = _localized_identity_reply(style, previous_extraction is not None, previous_extraction)
        if previous_extraction is not None:
            return previous_extraction.model_copy(
                update={
                    "intent_scope": "OUT_OF_SCOPE",
                    "draft_stage": "OUT_OF_SCOPE",
                    "response_style": style,
                    "detected_language": lang,
                    "assistant_reply_localized": id_reply,
                }
            )
        cat_f = active_cats[0] if active_cats else None
        return IntakeExtraction(
            intent_scope="OUT_OF_SCOPE",
            draft_stage="OUT_OF_SCOPE",
            detected_language=lang,  # type: ignore[arg-type]
            response_style=style,
            original_text=turn_input,
            normalized_text_en="Assistant identity inquiry.",
            ai_summary="Citizen asked for assistant identity.",
            suggested_category_id=cat_f.category_id if cat_f else "C028",
            suggested_category_name=cat_f.category if cat_f else "District Coordination",
            suggested_subcategory=cat_f.subcategory if cat_f else "Assistant inquiry",
            urgency="LOW",
            sentiment="CALM",
            confidence=0.0,
            confirmation_prompt_localized=id_reply,
            assistant_reply_localized=id_reply,
            ready_to_submit=False,
            used_fallback=True,
        )

    if previous_extraction is not None and _is_photo_declined(turn_input) and (previous_extraction.draft_stage == "READY_FOR_REVIEW" or previous_extraction.ready_to_submit):
        updated_ev = "attached" if has_image_attachment else "unavailable"
        declined_msg = _localized_photo_declined(style, None, ready=True)
        return previous_extraction.model_copy(
            update={
                "intent_scope": "CLARIFY_GRIEVANCE",
                "draft_stage": "READY_FOR_REVIEW",
                "ready_to_submit": True,
                "evidence_status": updated_ev,
                "response_style": style,
                "detected_language": lang,
                "assistant_reply_localized": declined_msg,
            }
        )

    if previous_extraction is not None and _is_summary_request(turn_input):
        ev_status = "attached" if (has_image_attachment or previous_extraction.evidence_status == "attached") else previous_extraction.evidence_status
        summary_src = previous_extraction.model_copy(update={"evidence_status": ev_status})
        summary_text = format_structured_summary(summary_src, style)
        if not previous_extraction.ready_to_submit:
            rem_dur = previous_extraction.suggested_category_id not in {"C010", "C017", "C018", "C026", "C027", "C028", "C030"} and not previous_extraction.duration_text
            rem_nat = previous_extraction.suggested_category_id in {"C003", "C004", "C005"} and not previous_extraction.issue_subtype
            next_q = localized_clarify_question(
                style,
                list(previous_extraction.missing_fields or []),
                category_id=previous_extraction.suggested_category_id,
                needs_nature=rem_nat,
                needs_duration=rem_dur,
                taluka_hint=previous_extraction.broad_location_taluka,
            )
            summary_text = f"{summary_text.split(chr(10) + chr(10))[0]}\n\n{next_q}"
        return summary_src.model_copy(
            update={
                "intent_scope": "CLARIFY_GRIEVANCE",
                "draft_stage": "READY_FOR_REVIEW" if previous_extraction.ready_to_submit else previous_extraction.draft_stage,
                "response_style": style,
                "detected_language": lang,
                "assistant_reply_localized": summary_text,
                "confirmation_prompt_localized": summary_text,
            }
        )

    if previous_extraction is not None and (previous_extraction.draft_stage == "READY_FOR_REVIEW" or previous_extraction.ready_to_submit):
        reply_action = _classify_confirmation_reply(turn_input, known_talukas=valid_talukas)
        if reply_action == "CONFIRM":
            return previous_extraction.model_copy(
                update={
                    "draft_stage": "CONFIRMED",
                    "ready_to_submit": True,
                    "response_style": style,
                    "detected_language": lang,
                    "assistant_reply_localized": localized_confirm_ack(style),
                }
            )
        if reply_action == "EDIT":
            edit_msg = localized_edit_prompt(style)
            return previous_extraction.model_copy(
                update={
                    "intent_scope": "CLARIFY_GRIEVANCE",
                    "draft_stage": "CLARIFYING",
                    "ready_to_submit": False,
                    "response_style": style,
                    "detected_language": lang,
                    "clarifying_question": edit_msg,
                    "assistant_reply_localized": edit_msg,
                }
            )

    skipped = _is_skip_clarification(turn_input)
    photo_declined = _is_photo_declined(turn_input)
    impact_declined = _is_impact_declined(turn_input)
    rejection_with_correction = bool(previous_extraction and _is_rejection_with_correction(turn_input))
    if previous_extraction and (skipped or photo_declined or impact_declined):
        effective_text = previous_extraction.original_text
    elif previous_extraction and previous_extraction.original_text and previous_extraction.original_text not in turn_input:
        effective_text = f"{previous_extraction.original_text}\n{turn_input}".strip()
    else:
        effective_text = raw_text

    lower_turn = turn_input.lower()
    matched_id = previous_extraction.suggested_category_id if previous_extraction else "C028"
    turn_water_subtype = _classify_water_subtype(turn_input)
    prev_subtype = previous_extraction.issue_subtype if previous_extraction else None

    if turn_water_subtype and (
        previous_extraction is None
        or matched_id in {"C003", "C004", "C005", "C028"}
        or rejection_with_correction
        or any(p in lower_turn for p in ("actually ", "not ", "instead ", "correction"))
    ):
        matched_id, issue_subtype, custom_sub_label = turn_water_subtype
        subtype_changed = bool(prev_subtype and prev_subtype != issue_subtype)
    else:
        issue_subtype = prev_subtype
        custom_sub_label = (
            _WATER_SUBTYPE_LABELS[issue_subtype][1]
            if issue_subtype and issue_subtype in _WATER_SUBTYPE_LABELS
            else None
        )
        subtype_changed = False
        if previous_extraction is None or previous_extraction.suggested_category_id == "C028":
            full_water = _classify_water_subtype(effective_text)
            search_text = effective_text if previous_extraction is None else turn_input
            search_lower = search_text.lower()
            for keywords, cid in _KEYWORD_FALLBACK_MAP:
                if any(k in search_lower or k in search_text for k in keywords):
                    matched_id = cid
                    break
            if full_water and matched_id in {"C003", "C004", "C005", "C028"}:
                matched_id, issue_subtype, custom_sub_label = full_water
            # Semantic assist in offline fallback when keywords miss newly added / unseen categories
            if matched_id == "C028" and category_classifier is not None:
                cands, degraded = category_classifier.retrieve_candidates(effective_text, active_cats, top_k=2)
                if not degraded and cands and cands[0].similarity_score >= 0.55 and cands[0].category_id != "C028":
                    matched_id = cands[0].category_id
        else:
            has_cat_correction = any(p in lower_turn for p in ("actually ", "not ", "instead ", "correction"))
            if has_cat_correction:
                for keywords, cid in _KEYWORD_FALLBACK_MAP:
                    if cid != matched_id and any(k in lower_turn or k in turn_input for k in keywords):
                        matched_id = cid
                        issue_subtype = None
                        custom_sub_label = None
                        break

    cat_map = {c.category_id: c for c in active_cats}
    cat = cat_map.get(matched_id) or (active_cats[0] if active_cats else None)
    positives, negated = _extract_positive_and_negated_talukas(turn_input, known_talukas=valid_talukas)
    if not positives and not negated and previous_extraction is None:
        positives, negated = _extract_positive_and_negated_talukas(effective_text, known_talukas=valid_talukas)
    prev_taluka = previous_extraction.broad_location_taluka if previous_extraction else None
    contradiction = len(positives) > 1 and not negated
    taluka_changed = bool(
        previous_extraction and (
            (not positives and prev_taluka in negated)
            or (positives and prev_taluka and positives[-1] != prev_taluka)
        )
    )
    taluka = positives[-1] if positives else (None if (prev_taluka in negated) else prev_taluka)

    citizen_loc_new, locality_new = _extract_citizen_location(turn_input, taluka, taluka_in_text=bool(positives))
    if citizen_loc_new is None and previous_extraction is None:
        eff_pos, _ = _extract_positive_and_negated_talukas(effective_text, known_talukas=valid_talukas)
        citizen_loc_new, locality_new = _extract_citizen_location(effective_text, taluka, taluka_in_text=bool(eff_pos))

    prev_cit_loc = previous_extraction.citizen_provided_location if previous_extraction else None
    prev_locality = previous_extraction.broad_location_locality if previous_extraction else None
    location_refined = bool(
        previous_extraction
        and citizen_loc_new
        and locality_new
        and (prev_cit_loc or "") != citizen_loc_new
    )
    correction_detected = taluka_changed or subtype_changed or location_refined

    if taluka_changed:
        locality = locality_new
        citizen_location = citizen_loc_new or taluka
    else:
        locality = locality_new or prev_locality
        if citizen_loc_new and (locality_new or not prev_cit_loc):
            citizen_location = citizen_loc_new
        else:
            citizen_location = prev_cit_loc or citizen_loc_new or (taluka if taluka and taluka != "Unspecified" else None)

    duration_new = _extract_duration(turn_input) or (_extract_duration(effective_text) if previous_extraction is None else None)
    duration_text = duration_new or (previous_extraction.duration_text if previous_extraction else None)
    affected_new = _extract_affected_scope(turn_input)
    if impact_declined and not affected_new:
        affected_new = "Not specified"
    affected_scope = affected_new or (previous_extraction.affected_scope if previous_extraction else None)
    evidence_status: str = (
        "attached"
        if (has_image_attachment or (previous_extraction and previous_extraction.evidence_status == "attached"))
        else (
            "unavailable"
            if (photo_declined or (previous_extraction and previous_extraction.evidence_status == "unavailable"))
            else "not_checked"
        )
    )

    missing: list[str] = []
    if not taluka:
        missing.append("broad_location_taluka")
    if len(effective_text.strip()) < 15:
        missing.append("detailed_description")

    cat_name = cat.category if cat else "District Coordination"
    cat_id = cat.category_id if cat else "C028"
    if cat_id == "C001" and any(
        p in effective_text.lower()
        for p in ("under construction", "under contrucation", "road bani nai", "road bani nahi", "road abhi tak", "adhura road", "अपूर्ण रस्ता")
    ):
        issue_subtype = "under_construction_road"
    sub_name = cat.subcategory if cat else "Complaint routed to wrong department"
    unmatched = cat_id == "C028" and not any(
        w in effective_text.lower() for w in ("wrong department", "transfer", "misrouted")
    )
    priority = cat.default_priority if cat else "MEDIUM"
    unknown_loc = _is_unknown_location(turn_input)
    if unknown_loc and not taluka:
        taluka = "Unspecified"
    if (
        taluka
        and taluka != "Unspecified"
        and not locality
        and not skipped
        and not unknown_loc
        and cat_id not in {"C010", "C017", "C018", "C026"}
        and "broad_location_locality" not in missing
    ):
        missing.append("broad_location_locality")
    already_asked_water = _already_asked_water_nature([], previous_extraction)
    needs_nature = (
        False
        if (skipped or already_asked_water)
        else _needs_category_clarification(effective_text, cat_id, skipped=skipped, issue_subtype=issue_subtype)
    )
    is_water = cat_id in {"C003", "C004", "C005"}
    _skip_duration_cats = {"C010", "C017", "C018", "C026", "C027", "C028", "C030"}
    needs_duration = (
        (cat_id not in _skip_duration_cats)
        and (not needs_nature)
        and (duration_text is None)
        and (not skipped)
        and (not unknown_loc)
        and (len(missing) == 0)
    )
    additional_issues = _detect_multiple_issues(effective_text, active_cats, cat_id)
    advisory = build_safety_advisory(cat_id, style)
    confirm_msg = localized_confirmation(style, citizen_location or taluka, missing)
    needs_problem_desc = unmatched and not skipped
    ready = (
        ((len(missing) == 0) or (unknown_loc and len(effective_text.strip()) >= 15))
        and (not needs_problem_desc)
        and (not needs_nature)
        and (not needs_duration)
        and (not contradiction)
    )

    if contradiction:
        clarify_q = (
            f"You mentioned multiple locations ({', '.join(positives)}). Which exact one should this complaint be routed to?"
        )
    elif ready:
        clarify_q = None
    else:
        ack = ""
        if correction_detected:
            ack = "Noted, updated accordingly."
        elif turn_number > 1 and custom_sub_label and not prev_subtype:
            ack = f"Understood. Recorded as {custom_sub_label.lower()}."
        elif turn_number > 1 and duration_new and not (previous_extraction and previous_extraction.duration_text):
            ack = f"Noted, ongoing for {duration_new}."
        elif turn_number == 1 and is_water and needs_nature and (citizen_location or duration_text):
            bits = [b for b in (citizen_location, duration_text) if b]
            ack = f"Noted ({', '.join(bits)})."
        clarify_q = localized_clarify_question(
            style,
            missing,
            category_id=cat_id,
            needs_nature=needs_nature,
            needs_duration=needs_duration,
            ack_prefix=ack,
            needs_problem_desc=needs_problem_desc,
            taluka_hint=taluka,
        )

    if photo_declined:
        reply = _localized_photo_declined(style, clarify_q, ready=ready)
    elif rejection_with_correction and ready:
        draft_ext_preview = IntakeExtraction(
            intent_scope="CLARIFY_GRIEVANCE",
            draft_stage="READY_FOR_REVIEW",
            detected_language=lang,  # type: ignore[arg-type]
            response_style=style,
            original_text=effective_text,
            normalized_text_en=effective_text,
            ai_summary=redact_pii_text(effective_text[:200]),
            suggested_category_id=cat_id,
            suggested_category_name=cat_name,
            suggested_subcategory=sub_name,
            issue_subtype=issue_subtype,
            broad_location_taluka=taluka,
            broad_location_locality=locality,
            citizen_provided_location=citizen_location,
            duration_text=duration_text,
            affected_scope=affected_scope,
            nearby_landmark=previous_extraction.nearby_landmark if previous_extraction else None,
            evidence_status=evidence_status,  # type: ignore[arg-type]
            urgency=priority,
            sentiment="CONCERNED",
            confidence=0.0,
            confirmation_prompt_localized=confirm_msg,
        )
        reply = "Draft not submitted. Updated details:\n\n" + format_structured_summary(draft_ext_preview, style)
    elif ready:
        if turn_number > 1 and issue_subtype and not prev_subtype and is_water:
            reply = _localized_subtype_ack_and_next(
                style,
                sub_name,
                issue_subtype,
                needs_duration=needs_duration,
                ask_impact=(affected_scope is None),
                missing=missing,
            )
        elif turn_number > 1 and affected_new and not (previous_extraction and previous_extraction.affected_scope):
            if style == "en":
                if impact_declined:
                    reply = (
                        "Understood. Let's continue—would you like to attach any photo evidence (optional), or review and submit your draft below?"
                        if evidence_status == "not_checked"
                        else "Understood. Your draft is ready in the Grievance Review panel below—you can review, edit, or submit it now."
                    )
                elif evidence_status == "not_checked":
                    reply = f"Understood. Impact recorded as {affected_scope}. Would you like to attach a photo (optional), or review and submit your draft below?"
                else:
                    reply = f"Understood. Impact recorded as {affected_scope}. Your draft is ready in the Grievance Review panel below."
            else:
                reply = confirm_msg
        elif turn_number > 1 and duration_new and not (previous_extraction and previous_extraction.duration_text) and is_water and not affected_scope:
            if style == "en":
                reply = f"Noted, ongoing for {duration_text}. Roughly how many households or area is affected? (Optional—or you can review and submit below.)"
            else:
                reply = confirm_msg
        else:
            reply = confirm_msg
    else:
        reply = clarify_q or confirm_msg

    if additional_issues and ready and not photo_declined:
        reply += f" (Note: I also noticed additional issue(s): {', '.join(additional_issues)}. We can file them separately right after this one.)"
    if advisory:
        reply = f"{advisory}\n\n{reply}"

    crafted_desc = craft_formal_description(
        cat_id=cat_id,
        sub_label=sub_name,
        issue_subtype=issue_subtype,
        citizen_location=citizen_location,
        locality=locality,
        taluka=taluka,
        duration_text=duration_text,
        affected_scope=affected_scope,
        raw_fallback=effective_text,
    )

    return IntakeExtraction(
        intent_scope="CLARIFY_GRIEVANCE" if turn_number > 1 else "NEW_GRIEVANCE",
        draft_stage="READY_FOR_REVIEW" if ready else "CLARIFYING",
        detected_language=lang,  # type: ignore[arg-type]
        response_style=style,
        original_text=effective_text,
        normalized_text_en=crafted_desc,
        ai_summary=crafted_desc,
        problem_understanding_summary=crafted_desc,
        suggested_category_id=cat_id,
        suggested_category_name=cat_name,
        suggested_subcategory=sub_name,
        issue_subtype=issue_subtype,
        broad_location_taluka=taluka,
        broad_location_locality=locality,
        citizen_provided_location=citizen_location,
        duration_text=duration_text,
        affected_scope=affected_scope,
        affected_households=affected_scope,
        nearby_landmark=previous_extraction.nearby_landmark if previous_extraction else None,
        evidence_status=evidence_status,  # type: ignore[arg-type]
        urgency=priority,
        sentiment="URGENT" if cat and cat.sensitive else "CONCERNED",
        confidence=0.0,
        missing_fields=missing,
        needs_essential_clarification=needs_nature,
        clarification_required=not ready,
        clarification_reason=("Missing required details" if not ready else None),
        clarifying_question=clarify_q,
        correction_detected=correction_detected,
        contradiction_needs_clarification=contradiction,
        additional_issues=additional_issues,
        certainty_map={
            "category": "inferred" if not unmatched else "missing",
            "location": "explicit" if (taluka and taluka != "Unspecified") else "missing",
            "duration": "explicit" if duration_text else "missing",
            "impact": "explicit" if affected_scope else "missing",
        },
        safety_advisory=advisory,
        unmatched_category_flag=unmatched,
        confirmation_prompt_localized=confirm_msg,
        assistant_reply_localized=reply,
        ready_to_submit=ready,
        tracking_code_mentioned=tracking_code,
        used_fallback=True,
    )
