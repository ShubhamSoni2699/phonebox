// PhoneBox interface translations for the voice assistant. See docs/DEVELOPMENT.md for the locale checks.
// Merged deeply into the other packs (check-release.py parses the JSON literal below). Later voice assistant work adds
// its keys (s.assistant.*) to each language here. The wake word "Dexter" stays as it is in every language.
function pbAssistantMerge(prev, extra) {
  const next = { ...prev };
  for (const [lang, pack] of Object.entries(extra)) {
    const old = next[lang] || {};
    next[lang] = {
      ...old,
      ...(pack.strings && { strings: { ...old.strings, ...pack.strings } }),
      ...(pack.catalog && { catalog: { ...old.catalog, ...pack.catalog } }),
      ...(pack.panel && { panel: { ...old.panel, ...pack.panel } }),
    };
  }
  return next;
}
window.PhoneBoxLocaleData = Object.assign(pbAssistantMerge(window.PhoneBoxLocaleData || {}, {
  "en": {
    "strings": {
      "s.assistant.title": "Voice assistant",
      "s.assistant.privacyOn": "Phone microphone: privacy on",
      "s.assistant.privacyOff": "Phone microphone: privacy off",
      "s.assistant.privacyUnknown": "Phone microphone: no report yet",
      "s.assistant.turnOn": "Turn on privacy",
      "s.assistant.hint": "Only a tap on the phone turns privacy off."
    }
  },
  "tr": {
    "strings": {
      "s.assistant.title": "Sesli asistan",
      "s.assistant.privacyOn": "Telefon mikrofonu: gizlilik açık",
      "s.assistant.privacyOff": "Telefon mikrofonu: gizlilik kapalı",
      "s.assistant.privacyUnknown": "Telefon mikrofonu: henüz rapor yok",
      "s.assistant.turnOn": "Gizliliği aç",
      "s.assistant.hint": "Gizliliği yalnızca telefona dokunarak kapatabilirsiniz."
    }
  },
  "de": {
    "strings": {
      "s.assistant.title": "Sprachassistent",
      "s.assistant.privacyOn": "Telefonmikrofon: Privatsphäre an",
      "s.assistant.privacyOff": "Telefonmikrofon: Privatsphäre aus",
      "s.assistant.privacyUnknown": "Telefonmikrofon: noch keine Meldung",
      "s.assistant.turnOn": "Privatsphäre einschalten",
      "s.assistant.hint": "Nur ein Tippen am Telefon schaltet die Privatsphäre wieder aus."
    }
  },
  "fr": {
    "strings": {
      "s.assistant.title": "Assistant vocal",
      "s.assistant.privacyOn": "Micro du téléphone : confidentialité activée",
      "s.assistant.privacyOff": "Micro du téléphone : confidentialité désactivée",
      "s.assistant.privacyUnknown": "Micro du téléphone : aucun rapport pour le moment",
      "s.assistant.turnOn": "Activer la confidentialité",
      "s.assistant.hint": "Seul un appui sur le téléphone désactive la confidentialité."
    }
  },
  "es": {
    "strings": {
      "s.assistant.title": "Asistente de voz",
      "s.assistant.privacyOn": "Micrófono del teléfono: privacidad activada",
      "s.assistant.privacyOff": "Micrófono del teléfono: privacidad desactivada",
      "s.assistant.privacyUnknown": "Micrófono del teléfono: aún sin informe",
      "s.assistant.turnOn": "Activar la privacidad",
      "s.assistant.hint": "Solo un toque en el teléfono desactiva la privacidad."
    }
  },
  "it": {
    "strings": {
      "s.assistant.title": "Assistente vocale",
      "s.assistant.privacyOn": "Microfono del telefono: privacy attiva",
      "s.assistant.privacyOff": "Microfono del telefono: privacy disattivata",
      "s.assistant.privacyUnknown": "Microfono del telefono: nessun rapporto finora",
      "s.assistant.turnOn": "Attiva la privacy",
      "s.assistant.hint": "Solo un tocco sul telefono disattiva la privacy."
    }
  },
  "pt": {
    "strings": {
      "s.assistant.title": "Assistente de voz",
      "s.assistant.privacyOn": "Microfone do telemóvel: privacidade ativada",
      "s.assistant.privacyOff": "Microfone do telemóvel: privacidade desativada",
      "s.assistant.privacyUnknown": "Microfone do telemóvel: ainda sem relatório",
      "s.assistant.turnOn": "Ativar a privacidade",
      "s.assistant.hint": "Só um toque no telemóvel desativa a privacidade."
    }
  },
  "pt-BR": {
    "strings": {
      "s.assistant.title": "Assistente de voz",
      "s.assistant.privacyOn": "Microfone do celular: privacidade ativada",
      "s.assistant.privacyOff": "Microfone do celular: privacidade desativada",
      "s.assistant.privacyUnknown": "Microfone do celular: ainda sem relatório",
      "s.assistant.turnOn": "Ativar a privacidade",
      "s.assistant.hint": "Somente um toque no celular desativa a privacidade."
    }
  },
  "ro": {
    "strings": {
      "s.assistant.title": "Asistent vocal",
      "s.assistant.privacyOn": "Microfonul telefonului: confidențialitate activată",
      "s.assistant.privacyOff": "Microfonul telefonului: confidențialitate dezactivată",
      "s.assistant.privacyUnknown": "Microfonul telefonului: niciun raport încă",
      "s.assistant.turnOn": "Activează confidențialitatea",
      "s.assistant.hint": "Numai o atingere pe telefon dezactivează confidențialitatea."
    }
  },
  "nl": {
    "strings": {
      "s.assistant.title": "Spraakassistent",
      "s.assistant.privacyOn": "Telefoonmicrofoon: privacy aan",
      "s.assistant.privacyOff": "Telefoonmicrofoon: privacy uit",
      "s.assistant.privacyUnknown": "Telefoonmicrofoon: nog geen melding",
      "s.assistant.turnOn": "Privacy inschakelen",
      "s.assistant.hint": "Alleen een tik op de telefoon zet privacy weer uit."
    }
  },
  "pl": {
    "strings": {
      "s.assistant.title": "Asystent głosowy",
      "s.assistant.privacyOn": "Mikrofon telefonu: prywatność włączona",
      "s.assistant.privacyOff": "Mikrofon telefonu: prywatność wyłączona",
      "s.assistant.privacyUnknown": "Mikrofon telefonu: brak raportu",
      "s.assistant.turnOn": "Włącz prywatność",
      "s.assistant.hint": "Tylko dotknięcie na telefonie wyłącza prywatność."
    }
  },
  "ru": {
    "strings": {
      "s.assistant.title": "Голосовой помощник",
      "s.assistant.privacyOn": "Микрофон телефона: приватность включена",
      "s.assistant.privacyOff": "Микрофон телефона: приватность выключена",
      "s.assistant.privacyUnknown": "Микрофон телефона: отчёта пока нет",
      "s.assistant.turnOn": "Включить приватность",
      "s.assistant.hint": "Выключить приватность можно только касанием на телефоне."
    }
  },
  "el": {
    "strings": {
      "s.assistant.title": "Φωνητικός βοηθός",
      "s.assistant.privacyOn": "Μικρόφωνο τηλεφώνου: απόρρητο ενεργό",
      "s.assistant.privacyOff": "Μικρόφωνο τηλεφώνου: απόρρητο ανενεργό",
      "s.assistant.privacyUnknown": "Μικρόφωνο τηλεφώνου: δεν υπάρχει αναφορά ακόμη",
      "s.assistant.turnOn": "Ενεργοποίηση απορρήτου",
      "s.assistant.hint": "Μόνο ένα άγγιγμα στο τηλέφωνο απενεργοποιεί το απόρρητο."
    }
  },
  "vi": {
    "strings": {
      "s.assistant.title": "Trợ lý giọng nói",
      "s.assistant.privacyOn": "Micro điện thoại: bật quyền riêng tư",
      "s.assistant.privacyOff": "Micro điện thoại: tắt quyền riêng tư",
      "s.assistant.privacyUnknown": "Micro điện thoại: chưa có báo cáo",
      "s.assistant.turnOn": "Bật quyền riêng tư",
      "s.assistant.hint": "Chỉ một lần chạm trên điện thoại mới tắt được quyền riêng tư."
    }
  },
  "zh": {
    "strings": {
      "s.assistant.title": "语音助手",
      "s.assistant.privacyOn": "手机麦克风：隐私已开启",
      "s.assistant.privacyOff": "手机麦克风：隐私已关闭",
      "s.assistant.privacyUnknown": "手机麦克风：尚无报告",
      "s.assistant.turnOn": "开启隐私",
      "s.assistant.hint": "只有在手机上点按才能关闭隐私。"
    }
  },
  "ja": {
    "strings": {
      "s.assistant.title": "音声アシスタント",
      "s.assistant.privacyOn": "スマートフォンのマイク：プライバシー オン",
      "s.assistant.privacyOff": "スマートフォンのマイク：プライバシー オフ",
      "s.assistant.privacyUnknown": "スマートフォンのマイク：まだ報告がありません",
      "s.assistant.turnOn": "プライバシーをオンにする",
      "s.assistant.hint": "プライバシーをオフにできるのは、スマートフォンでのタップだけです。"
    }
  },
  "ko": {
    "strings": {
      "s.assistant.title": "음성 비서",
      "s.assistant.privacyOn": "휴대폰 마이크: 개인 정보 보호 켜짐",
      "s.assistant.privacyOff": "휴대폰 마이크: 개인 정보 보호 꺼짐",
      "s.assistant.privacyUnknown": "휴대폰 마이크: 아직 보고 없음",
      "s.assistant.turnOn": "개인 정보 보호 켜기",
      "s.assistant.hint": "휴대폰에서 탭해야만 개인 정보 보호를 끌 수 있습니다."
    }
  },
  "id": {
    "strings": {
      "s.assistant.title": "Asisten suara",
      "s.assistant.privacyOn": "Mikrofon ponsel: privasi aktif",
      "s.assistant.privacyOff": "Mikrofon ponsel: privasi nonaktif",
      "s.assistant.privacyUnknown": "Mikrofon ponsel: belum ada laporan",
      "s.assistant.turnOn": "Aktifkan privasi",
      "s.assistant.hint": "Hanya ketukan di ponsel yang menonaktifkan privasi."
    }
  },
  "th": {
    "strings": {
      "s.assistant.title": "ผู้ช่วยเสียง",
      "s.assistant.privacyOn": "ไมโครโฟนของโทรศัพท์: เปิดความเป็นส่วนตัว",
      "s.assistant.privacyOff": "ไมโครโฟนของโทรศัพท์: ปิดความเป็นส่วนตัว",
      "s.assistant.privacyUnknown": "ไมโครโฟนของโทรศัพท์: ยังไม่มีรายงาน",
      "s.assistant.turnOn": "เปิดความเป็นส่วนตัว",
      "s.assistant.hint": "ต้องแตะที่โทรศัพท์เท่านั้นจึงจะปิดความเป็นส่วนตัวได้"
    }
  },
  "uk": {
    "strings": {
      "s.assistant.title": "Голосовий помічник",
      "s.assistant.privacyOn": "Мікрофон телефона: приватність увімкнено",
      "s.assistant.privacyOff": "Мікрофон телефона: приватність вимкнено",
      "s.assistant.privacyUnknown": "Мікрофон телефона: звіту ще немає",
      "s.assistant.turnOn": "Увімкнути приватність",
      "s.assistant.hint": "Вимкнути приватність можна лише дотиком на телефоні."
    }
  },
  "hi": {
    "strings": {
      "s.assistant.title": "वॉइस असिस्टेंट",
      "s.assistant.privacyOn": "फ़ोन का माइक्रोफ़ोन: गोपनीयता चालू",
      "s.assistant.privacyOff": "फ़ोन का माइक्रोफ़ोन: गोपनीयता बंद",
      "s.assistant.privacyUnknown": "फ़ोन का माइक्रोफ़ोन: अभी तक कोई रिपोर्ट नहीं",
      "s.assistant.turnOn": "गोपनीयता चालू करें",
      "s.assistant.hint": "गोपनीयता केवल फ़ोन पर टैप करने से बंद होती है।"
    }
  },
  "cs": {
    "strings": {
      "s.assistant.title": "Hlasový asistent",
      "s.assistant.privacyOn": "Mikrofon telefonu: soukromí zapnuto",
      "s.assistant.privacyOff": "Mikrofon telefonu: soukromí vypnuto",
      "s.assistant.privacyUnknown": "Mikrofon telefonu: zatím žádné hlášení",
      "s.assistant.turnOn": "Zapnout soukromí",
      "s.assistant.hint": "Soukromí vypne jen klepnutí na telefonu."
    }
  },
  "ar": {
    "strings": {
      "s.assistant.title": "المساعد الصوتي",
      "s.assistant.privacyOn": "ميكروفون الهاتف: الخصوصية مفعّلة",
      "s.assistant.privacyOff": "ميكروفون الهاتف: الخصوصية متوقفة",
      "s.assistant.privacyUnknown": "ميكروفون الهاتف: لا يوجد تقرير بعد",
      "s.assistant.turnOn": "تفعيل الخصوصية",
      "s.assistant.hint": "لا يوقف الخصوصية إلا نقرة على الهاتف."
    }
  },
  "zh-Hant": {
    "strings": {
      "s.assistant.title": "語音助理",
      "s.assistant.privacyOn": "手機麥克風：隱私已開啟",
      "s.assistant.privacyOff": "手機麥克風：隱私已關閉",
      "s.assistant.privacyUnknown": "手機麥克風：尚無回報",
      "s.assistant.turnOn": "開啟隱私",
      "s.assistant.hint": "只有在手機上點一下才能關閉隱私。"
    }
  }
}));
