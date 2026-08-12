import React, { createContext, useContext, useEffect, useMemo, useState } from "react";

/**
 * Lightweight i18n for GoMeet UI chrome. We keep this deliberately small –
 * the app's chat + bios already flow through Gemini translation on the
 * backend; this dictionary just covers static UI labels (nav, buttons,
 * headers) so the whole app feels localized when the user picks a new
 * language. Any key that isn't in the dictionary falls back to the
 * English string that the caller passed as the default.
 */

const DICTIONARY = {
  en: {},
  es: {
    // Bottom nav
    "nav.live": "En vivo",
    "nav.discover": "Descubrir",
    "nav.match": "Match",
    "nav.chat": "Chat",
    "nav.me": "Yo",
    "nav.home": "Inicio",
    "model.nav.payouts": "Pagos",
    "model.nav.more": "Más",
    // Profile
    "profile.topup": "Recargar monedas",
    "profile.language": "Idioma",
    "profile.store": "Tienda · marcos y efectos",
    "profile.bag": "Mi mochila",
    "profile.games": "Casino y minijuegos",
    "profile.support": "Soporte y tickets",
    "profile.favorites": "Amigos y favoritos",
    "profile.settings": "Ajustes",
    "profile.signout": "Cerrar sesión",
    "profile.coins": "monedas",
    "profile.new_badge": "NUEVO",
    // Common
    "common.save": "Guardar",
    "common.cancel": "Cancelar",
    "common.send": "Enviar",
    "common.close": "Cerrar",
    "common.back": "Atrás",
    "common.loading": "Cargando…",
    "common.online": "En línea",
    "common.offline": "Sin conexión",
    "common.live": "EN VIVO",
    "common.free": "GRATIS",
    // Discover / Live
    "discover.title": "Descubrir modelos",
    "discover.search": "Buscar por nombre…",
    "discover.no_models": "No hay modelos aún.",
    "live.title": "Transmisiones en vivo",
    "live.no_lives": "Nadie está en vivo ahora.",
    // Chat / Messages
    "messages.title": "Mensajes",
    "messages.no_conversations": "Aún no hay conversaciones.",
    "chat.say_hi": "Saluda 💬",
    "chat.type_message": "Escribe un mensaje…",
    // Wallet
    "wallet.title": "Cartera",
    "wallet.balance": "Saldo",
    "wallet.buy_coins": "Comprar monedas",
    "model.overview.available_balance": "Saldo disponible", "model.overview.usd_ready": "USD listos para retirar", "model.overview.request_payout": "Solicitar pago", "model.stat.calls": "Llamadas", "model.stat.minutes": "Minutos", "model.stat.gifts": "Regalos", "model.more.activity": "Actividad", "model.more.notices": "Avisos", "model.more.gifts_received": "Regalos recibidos", "model.more.history": "Historial de llamadas y regalos", "model.more.blocked_users": "Usuarios bloqueados", "model.more.studio_group": "Estudio", "model.more.timeline_studio": "Estudio de publicaciones", "model.more.account_group": "Cuenta", "model.notices.title": "Avisos del Admin", "model.notices.hint": "Mensajes oficiales del equipo.", "model.notices.empty": "Sin avisos del admin.", "model.blocked.title": "Usuarios bloqueados", "model.blocked.hint": "No pueden escribirte ni llamarte.", "model.blocked.empty": "No has bloqueado a nadie.", "model.blocked.unblock": "Desbloquear", "model.payouts.method_title": "Método de pago", "model.payouts.history_title": "Historial de pagos",
  
  },
  pt: {
    "nav.live": "Ao vivo", "nav.discover": "Descobrir", "nav.match": "Match", "nav.chat": "Chat", "nav.me": "Eu",
    "profile.topup": "Recarregar moedas", "profile.language": "Idioma", "profile.store": "Loja · molduras e efeitos",
    "profile.bag": "Minha mochila", "profile.games": "Cassino e minijogos", "profile.support": "Suporte e tickets",
    "profile.favorites": "Amigos e favoritos", "profile.settings": "Ajustes", "profile.signout": "Sair", "profile.coins": "moedas", "profile.new_badge": "NOVO",
    "common.save": "Salvar", "common.cancel": "Cancelar", "common.send": "Enviar", "common.close": "Fechar", "common.back": "Voltar",
    "common.loading": "Carregando…", "common.online": "Online", "common.offline": "Offline", "common.live": "AO VIVO", "common.free": "GRÁTIS",
    "discover.title": "Descobrir modelos", "discover.search": "Buscar por nome…", "discover.no_models": "Nenhuma modelo ainda.",
    "live.title": "Transmissões ao vivo", "live.no_lives": "Ninguém está ao vivo agora.",
    "messages.title": "Mensagens", "messages.no_conversations": "Ainda sem conversas.",
    "chat.say_hi": "Diga oi 💬", "chat.type_message": "Digite uma mensagem…",
    "wallet.title": "Carteira", "wallet.balance": "Saldo", "wallet.buy_coins": "Comprar moedas",
    "nav.home": "Início", "nav.latest": "Recentes", "model.nav.payouts": "Pagamentos", "model.nav.more": "Mais", "model.tab.info": "Info", "model.tab.moments": "Momentos", "model.field.display_name": "NOME DE EXIBIÇÃO", "model.field.bio": "BIO", "model.field.private_price": "PREÇO DO SHOW PRIVADO (MOEDAS/MIN)", "model.field.add_photo": "Adicionar foto", "model.field.photo_gallery": "Galeria", "model.field.upload_hint": "Envie do dispositivo · Toque numa foto para defini-la como principal", "model.field.max_private": "Preço máximo: 240 moedas/min", "model.field.earn_hint": "Você ganha 50% de cada moeda. Padrão: 120 moedas/min.",
    "model.overview.available_balance": "Saldo disponível", "model.overview.usd_ready": "USD prontos para saque", "model.overview.request_payout": "Solicitar pagamento", "model.stat.calls": "Chamadas", "model.stat.minutes": "Minutos", "model.stat.gifts": "Presentes", "model.more.activity": "Atividade", "model.more.notices": "Avisos", "model.more.gifts_received": "Presentes recebidos", "model.more.history": "Histórico de chamadas e presentes", "model.more.blocked_users": "Usuários bloqueados", "model.more.studio_group": "Estúdio", "model.more.timeline_studio": "Estúdio de publicações", "model.more.account_group": "Conta", "model.notices.title": "Avisos do admin", "model.notices.hint": "Mensagens oficiais da plataforma.", "model.notices.empty": "Sem avisos do admin.", "model.blocked.title": "Usuários bloqueados", "model.blocked.hint": "Não podem enviar mensagens nem ligar para você.", "model.blocked.empty": "Você ainda não bloqueou ninguém.", "model.blocked.unblock": "Desbloquear", "model.payouts.method_title": "Método de pagamento", "model.payouts.history_title": "Histórico de pagamentos",
  
  
  },
  fr: {
    "nav.live": "En direct", "nav.discover": "Découvrir", "nav.match": "Match", "nav.chat": "Chat", "nav.me": "Moi",
    "profile.topup": "Recharger des pièces", "profile.language": "Langue", "profile.store": "Boutique · cadres & effets",
    "profile.bag": "Mon sac", "profile.games": "Casino & mini-jeux", "profile.support": "Support & tickets",
    "profile.favorites": "Amis et favoris", "profile.settings": "Paramètres", "profile.signout": "Se déconnecter", "profile.coins": "pièces", "profile.new_badge": "NOUVEAU",
    "common.save": "Enregistrer", "common.cancel": "Annuler", "common.send": "Envoyer", "common.close": "Fermer", "common.back": "Retour",
    "common.loading": "Chargement…", "common.online": "En ligne", "common.offline": "Hors ligne", "common.live": "EN DIRECT", "common.free": "GRATUIT",
    "discover.title": "Découvrir des modèles", "discover.search": "Rechercher…", "discover.no_models": "Pas de modèle pour l'instant.",
    "live.title": "Diffusions en direct", "live.no_lives": "Personne en direct maintenant.",
    "messages.title": "Messages", "messages.no_conversations": "Aucune conversation.",
    "chat.say_hi": "Dis salut 💬", "chat.type_message": "Écris un message…",
    "wallet.title": "Portefeuille", "wallet.balance": "Solde", "wallet.buy_coins": "Acheter des pièces",
    "nav.home": "Accueil", "nav.latest": "Récents", "model.nav.payouts": "Paiements", "model.nav.more": "Plus", "model.tab.info": "Infos", "model.tab.moments": "Moments", "model.field.display_name": "NOM AFFICHÉ", "model.field.bio": "BIO", "model.field.private_price": "TARIF DU SHOW PRIVÉ (PIÈCES/MIN)", "model.field.add_photo": "Ajouter une photo", "model.field.photo_gallery": "Galerie", "model.field.upload_hint": "Depuis l'appareil · Appuie sur une photo pour la définir en principale", "model.field.max_private": "Tarif max : 240 pièces/min", "model.field.earn_hint": "Tu gagnes 50 % de chaque pièce. Tarif standard : 120 pièces/min.",
    "model.overview.available_balance": "Solde disponible", "model.overview.usd_ready": "USD prêts pour paiement", "model.overview.request_payout": "Demander un paiement", "model.stat.calls": "Appels", "model.stat.minutes": "Minutes", "model.stat.gifts": "Cadeaux", "model.more.activity": "Activité", "model.more.notices": "Avis", "model.more.gifts_received": "Cadeaux reçus", "model.more.history": "Historique d'appels et cadeaux", "model.more.blocked_users": "Utilisateurs bloqués", "model.more.studio_group": "Studio", "model.more.timeline_studio": "Studio de publications", "model.more.account_group": "Compte", "model.notices.title": "Avis administrateur", "model.notices.hint": "Messages officiels de l'équipe.", "model.notices.empty": "Aucun avis pour l'instant.", "model.blocked.title": "Utilisateurs bloqués", "model.blocked.hint": "Ils ne peuvent ni t'écrire ni t'appeler.", "model.blocked.empty": "Tu n'as bloqué personne.", "model.blocked.unblock": "Débloquer", "model.payouts.method_title": "Méthode de paiement", "model.payouts.history_title": "Historique des paiements",
  
  
  },
  de: {
    "nav.live": "Live", "nav.discover": "Entdecken", "nav.match": "Match", "nav.chat": "Chat", "nav.me": "Ich",
    "profile.topup": "Coins aufladen", "profile.language": "Sprache", "profile.store": "Shop · Rahmen & Effekte",
    "profile.bag": "Mein Rucksack", "profile.games": "Casino & Minispiele", "profile.support": "Support & Tickets",
    "profile.favorites": "Freunde & Favoriten", "profile.settings": "Einstellungen", "profile.signout": "Abmelden", "profile.coins": "Coins", "profile.new_badge": "NEU",
    "common.save": "Speichern", "common.cancel": "Abbrechen", "common.send": "Senden", "common.close": "Schließen", "common.back": "Zurück",
    "common.loading": "Lädt…", "common.online": "Online", "common.offline": "Offline", "common.live": "LIVE", "common.free": "GRATIS",
    "discover.title": "Models entdecken", "discover.search": "Nach Namen suchen…", "discover.no_models": "Noch keine Models.",
    "live.title": "Live-Streams", "live.no_lives": "Niemand ist gerade live.",
    "messages.title": "Nachrichten", "messages.no_conversations": "Noch keine Chats.",
    "chat.say_hi": "Sag Hallo 💬", "chat.type_message": "Nachricht schreiben…",
    "wallet.title": "Geldbörse", "wallet.balance": "Guthaben", "wallet.buy_coins": "Coins kaufen",
    "nav.home": "Start", "nav.latest": "Neueste", "model.nav.payouts": "Auszahlungen", "model.nav.more": "Mehr", "model.tab.info": "Info", "model.tab.moments": "Momente", "model.field.display_name": "ANZEIGENAME", "model.field.bio": "BIO", "model.field.private_price": "PRIVATSHOW-PREIS (COINS/MIN)", "model.field.add_photo": "Foto hinzufügen", "model.field.photo_gallery": "Galerie", "model.field.upload_hint": "Vom Gerät hochladen · Auf ein Foto tippen, um es als Profilbild zu setzen", "model.field.max_private": "Max. Preis: 240 Coins/Min", "model.field.earn_hint": "Du erhältst 50 % jeder Coin. Standard: 120 Coins/Min.",
    "model.overview.available_balance": "Verfügbares Guthaben", "model.overview.usd_ready": "USD bereit zur Auszahlung", "model.overview.request_payout": "Auszahlung anfordern", "model.stat.calls": "Anrufe", "model.stat.minutes": "Minuten", "model.stat.gifts": "Geschenke", "model.more.activity": "Aktivität", "model.more.notices": "Hinweise", "model.more.gifts_received": "Erhaltene Geschenke", "model.more.history": "Anruf- & Geschenkverlauf", "model.more.blocked_users": "Blockierte", "model.more.studio_group": "Studio", "model.more.timeline_studio": "Timeline-Studio", "model.more.account_group": "Konto", "model.notices.title": "Admin-Hinweise", "model.notices.hint": "Offizielle Nachrichten des Teams.", "model.notices.empty": "Noch keine Admin-Hinweise.", "model.blocked.title": "Blockierte Nutzer", "model.blocked.hint": "Sie können dir nicht schreiben oder anrufen.", "model.blocked.empty": "Noch niemand blockiert.", "model.blocked.unblock": "Entsperren", "model.payouts.method_title": "Auszahlungsmethode", "model.payouts.history_title": "Auszahlungsverlauf",
  
  
  },
  it: {
    "nav.live": "Live", "nav.discover": "Scopri", "nav.match": "Match", "nav.chat": "Chat", "nav.me": "Io",
    "profile.topup": "Ricarica monete", "profile.language": "Lingua", "profile.store": "Negozio · cornici ed effetti",
    "profile.bag": "Il mio zaino", "profile.games": "Casinò & mini giochi", "profile.support": "Supporto & ticket",
    "profile.favorites": "Amici e preferiti", "profile.settings": "Impostazioni", "profile.signout": "Esci", "profile.coins": "monete", "profile.new_badge": "NUOVO",
    "common.save": "Salva", "common.cancel": "Annulla", "common.send": "Invia", "common.close": "Chiudi", "common.back": "Indietro",
    "common.loading": "Caricamento…", "common.online": "Online", "common.offline": "Offline", "common.live": "LIVE", "common.free": "GRATIS",
    "discover.title": "Scopri modelle", "discover.search": "Cerca per nome…", "discover.no_models": "Nessuna modella ancora.",
    "live.title": "Trasmissioni live", "live.no_lives": "Nessuno è in diretta ora.",
    "messages.title": "Messaggi", "messages.no_conversations": "Ancora nessuna conversazione.",
    "chat.say_hi": "Saluta 💬", "chat.type_message": "Scrivi un messaggio…",
    "wallet.title": "Portafoglio", "wallet.balance": "Saldo", "wallet.buy_coins": "Acquista monete",
    "nav.home": "Home", "nav.latest": "Ultimi", "model.nav.payouts": "Pagamenti", "model.nav.more": "Altro", "model.tab.info": "Info", "model.tab.moments": "Momenti", "model.field.display_name": "NOME VISUALIZZATO", "model.field.bio": "BIO", "model.field.private_price": "PREZZO SHOW PRIVATO (MONETE/MIN)", "model.field.add_photo": "Aggiungi foto", "model.field.photo_gallery": "Galleria", "model.field.upload_hint": "Carica dal dispositivo · Tocca una foto per usarla come profilo", "model.field.max_private": "Prezzo max: 240 monete/min", "model.field.earn_hint": "Guadagni il 50 % di ogni moneta. Standard: 120 monete/min.",
    "model.overview.available_balance": "Saldo disponibile", "model.overview.usd_ready": "USD pronti al ritiro", "model.overview.request_payout": "Richiedi pagamento", "model.stat.calls": "Chiamate", "model.stat.minutes": "Minuti", "model.stat.gifts": "Regali", "model.more.activity": "Attività", "model.more.notices": "Avvisi", "model.more.gifts_received": "Regali ricevuti", "model.more.history": "Cronologia chiamate e regali", "model.more.blocked_users": "Utenti bloccati", "model.more.studio_group": "Studio", "model.more.timeline_studio": "Studio pubblicazioni", "model.more.account_group": "Account", "model.notices.title": "Avvisi admin", "model.notices.hint": "Messaggi ufficiali del team.", "model.notices.empty": "Nessun avviso admin.", "model.blocked.title": "Utenti bloccati", "model.blocked.hint": "Non possono scriverti o chiamarti.", "model.blocked.empty": "Non hai bloccato nessuno.", "model.blocked.unblock": "Sblocca", "model.payouts.method_title": "Metodo di pagamento", "model.payouts.history_title": "Cronologia pagamenti",
  
  
  },
  ru: {
    "nav.live": "Эфир", "nav.discover": "Обзор", "nav.match": "Мэтч", "nav.chat": "Чат", "nav.me": "Я",
    "profile.topup": "Пополнить монеты", "profile.language": "Язык", "profile.store": "Магазин · рамки и эффекты",
    "profile.bag": "Мой рюкзак", "profile.games": "Казино и мини-игры", "profile.support": "Поддержка",
    "profile.favorites": "Друзья и избранное", "profile.settings": "Настройки", "profile.signout": "Выйти", "profile.coins": "монет", "profile.new_badge": "НОВОЕ",
    "common.save": "Сохранить", "common.cancel": "Отмена", "common.send": "Отправить", "common.close": "Закрыть", "common.back": "Назад",
    "common.loading": "Загрузка…", "common.online": "Онлайн", "common.offline": "Офлайн", "common.live": "ЭФИР", "common.free": "БЕСПЛАТНО",
    "discover.title": "Найти моделей", "discover.search": "Поиск по имени…", "discover.no_models": "Пока никого нет.",
    "live.title": "Прямые эфиры", "live.no_lives": "Сейчас никто не в эфире.",
    "messages.title": "Сообщения", "messages.no_conversations": "Пока нет бесед.",
    "chat.say_hi": "Поздоровайтесь 💬", "chat.type_message": "Написать сообщение…",
    "wallet.title": "Кошелёк", "wallet.balance": "Баланс", "wallet.buy_coins": "Купить монеты",
    "nav.home": "Главная", "nav.latest": "Новое", "model.nav.payouts": "Выплаты", "model.nav.more": "Ещё", "model.tab.info": "Инфо", "model.tab.moments": "Моменты", "model.field.display_name": "ИМЯ НА ЭКРАНЕ", "model.field.bio": "БИО", "model.field.private_price": "ЦЕНА ПРИВАТНОГО ШОУ (МОНЕТ/МИН)", "model.field.add_photo": "Добавить фото", "model.field.photo_gallery": "Галерея", "model.field.upload_hint": "Загрузите с устройства · Нажмите на фото, чтобы установить как основное", "model.field.max_private": "Макс. цена: 240 монет/мин", "model.field.earn_hint": "Вы получаете 50 % с каждой монеты. Стандарт: 120 монет/мин.",
    "model.overview.available_balance": "Доступный баланс", "model.overview.usd_ready": "USD готово к выводу", "model.overview.request_payout": "Запросить выплату", "model.stat.calls": "Звонки", "model.stat.minutes": "Минуты", "model.stat.gifts": "Подарки", "model.more.activity": "Активность", "model.more.notices": "Уведомления", "model.more.gifts_received": "Полученные подарки", "model.more.history": "История звонков и подарков", "model.more.blocked_users": "Заблокированные", "model.more.studio_group": "Студия", "model.more.timeline_studio": "Студия ленты", "model.more.account_group": "Аккаунт", "model.notices.title": "Уведомления админа", "model.notices.hint": "Официальные сообщения команды.", "model.notices.empty": "Пока нет уведомлений.", "model.blocked.title": "Заблокированные", "model.blocked.hint": "Не могут писать или звонить.", "model.blocked.empty": "Вы никого не блокировали.", "model.blocked.unblock": "Разблокировать", "model.payouts.method_title": "Способ выплаты", "model.payouts.history_title": "История выплат",
  
  
  },
  tr: {
    "nav.live": "Canlı", "nav.discover": "Keşfet", "nav.match": "Eşleş", "nav.chat": "Sohbet", "nav.me": "Ben",
    "profile.topup": "Coin yükle", "profile.language": "Dil", "profile.store": "Mağaza · çerçeveler & efektler",
    "profile.bag": "Çantam", "profile.games": "Casino & mini oyunlar", "profile.support": "Destek",
    "profile.favorites": "Arkadaşlar ve favoriler", "profile.settings": "Ayarlar", "profile.signout": "Çıkış yap", "profile.coins": "coin", "profile.new_badge": "YENİ",
    "common.save": "Kaydet", "common.cancel": "İptal", "common.send": "Gönder", "common.close": "Kapat", "common.back": "Geri",
    "common.loading": "Yükleniyor…", "common.online": "Çevrimiçi", "common.offline": "Çevrimdışı", "common.live": "CANLI", "common.free": "ÜCRETSİZ",
    "discover.title": "Modelleri keşfet", "discover.search": "İsimle ara…", "discover.no_models": "Henüz model yok.",
    "live.title": "Canlı yayınlar", "live.no_lives": "Şu an canlı kimse yok.",
    "messages.title": "Mesajlar", "messages.no_conversations": "Henüz konuşma yok.",
    "chat.say_hi": "Merhaba de 💬", "chat.type_message": "Mesaj yaz…",
    "wallet.title": "Cüzdan", "wallet.balance": "Bakiye", "wallet.buy_coins": "Coin satın al",
    "nav.home": "Anasayfa", "nav.latest": "Son eklenenler", "model.nav.payouts": "Ödemeler", "model.nav.more": "Daha fazla", "model.tab.info": "Bilgi", "model.tab.moments": "Anlar", "model.field.display_name": "GÖRÜNEN AD", "model.field.bio": "BİYO", "model.field.private_price": "ÖZEL ŞOV FİYATI (COIN/DK)", "model.field.add_photo": "Fotoğraf ekle", "model.field.photo_gallery": "Galeri", "model.field.upload_hint": "Cihazdan yükle · Profil fotoğrafı olarak ayarlamak için bir fotoğrafa dokun", "model.field.max_private": "Maksimum fiyat: 240 coin/dk", "model.field.earn_hint": "Her coinden %50 kazanırsın. Standart: 120 coin/dk.",
    "model.overview.available_balance": "Kullanılabilir bakiye", "model.overview.usd_ready": "USD ödeme hazır", "model.overview.request_payout": "Ödeme talep et", "model.stat.calls": "Aramalar", "model.stat.minutes": "Dakikalar", "model.stat.gifts": "Hediyeler", "model.more.activity": "Aktivite", "model.more.notices": "Bildirimler", "model.more.gifts_received": "Alınan hediyeler", "model.more.history": "Arama ve hediye geçmişi", "model.more.blocked_users": "Engellenenler", "model.more.studio_group": "Studio", "model.more.timeline_studio": "İçerik stüdyosu", "model.more.account_group": "Hesap", "model.notices.title": "Yönetici bildirimleri", "model.notices.hint": "Platform ekibinden resmi mesajlar.", "model.notices.empty": "Henüz bildirim yok.", "model.blocked.title": "Engellenen kullanıcılar", "model.blocked.hint": "Sana yazamaz veya arayamazlar.", "model.blocked.empty": "Kimseyi engellemedin.", "model.blocked.unblock": "Engeli kaldır", "model.payouts.method_title": "Ödeme yöntemi", "model.payouts.history_title": "Ödeme geçmişi",
  
  
  },
  ar: {
    "nav.live": "مباشر", "nav.discover": "اكتشاف", "nav.match": "تطابق", "nav.chat": "دردشة", "nav.me": "أنا",
    "profile.topup": "شحن العملات", "profile.language": "اللغة", "profile.store": "المتجر · إطارات ومؤثرات",
    "profile.bag": "حقيبتي", "profile.games": "كازينو وألعاب صغيرة", "profile.support": "الدعم",
    "profile.favorites": "الأصدقاء والمفضلة", "profile.settings": "الإعدادات", "profile.signout": "تسجيل الخروج", "profile.coins": "عملات", "profile.new_badge": "جديد",
    "common.save": "حفظ", "common.cancel": "إلغاء", "common.send": "إرسال", "common.close": "إغلاق", "common.back": "رجوع",
    "common.loading": "جارٍ التحميل…", "common.online": "متصل", "common.offline": "غير متصل", "common.live": "مباشر", "common.free": "مجاني",
    "discover.title": "اكتشف الموديلات", "discover.search": "ابحث بالاسم…", "discover.no_models": "لا يوجد موديلات بعد.",
    "live.title": "البث المباشر", "live.no_lives": "لا أحد يبث الآن.",
    "messages.title": "الرسائل", "messages.no_conversations": "لا محادثات بعد.",
    "chat.say_hi": "قل مرحباً 💬", "chat.type_message": "اكتب رسالة…",
    "wallet.title": "المحفظة", "wallet.balance": "الرصيد", "wallet.buy_coins": "شراء العملات",
    "nav.home": "الرئيسية", "nav.latest": "الأحدث", "model.nav.payouts": "المدفوعات", "model.nav.more": "المزيد", "model.tab.info": "معلومات", "model.tab.moments": "لحظات", "model.field.display_name": "اسم العرض", "model.field.bio": "نبذة", "model.field.private_price": "سعر العرض الخاص (عملات/دقيقة)", "model.field.add_photo": "إضافة صورة", "model.field.photo_gallery": "معرض الصور", "model.field.upload_hint": "ارفع من الجهاز · اضغط على صورة لجعلها الصورة الرئيسية", "model.field.max_private": "الحد الأقصى: 240 عملة/دقيقة", "model.field.earn_hint": "تكسب 50 % من كل عملة. السعر القياسي: 120 عملة/دقيقة.",
    "model.overview.available_balance": "الرصيد المتاح", "model.overview.usd_ready": "USD جاهز للسحب", "model.overview.request_payout": "طلب دفع", "model.stat.calls": "المكالمات", "model.stat.minutes": "الدقائق", "model.stat.gifts": "الهدايا", "model.more.activity": "النشاط", "model.more.notices": "الإشعارات", "model.more.gifts_received": "الهدايا المستلمة", "model.more.history": "سجل المكالمات والهدايا", "model.more.blocked_users": "المستخدمون المحظورون", "model.more.studio_group": "الاستوديو", "model.more.timeline_studio": "استوديو المنشورات", "model.more.account_group": "الحساب", "model.notices.title": "إشعارات المشرف", "model.notices.hint": "رسائل رسمية من الفريق.", "model.notices.empty": "لا توجد إشعارات بعد.", "model.blocked.title": "المستخدمون المحظورون", "model.blocked.hint": "لا يمكنهم مراسلتك أو الاتصال بك.", "model.blocked.empty": "لم تحظر أحداً بعد.", "model.blocked.unblock": "إلغاء الحظر", "model.payouts.method_title": "طريقة الدفع", "model.payouts.history_title": "سجل المدفوعات",
  
  
  },
  hi: {
    "nav.live": "लाइव", "nav.discover": "खोजें", "nav.match": "मैच", "nav.chat": "चैट", "nav.me": "मैं",
    "profile.topup": "सिक्के जोड़ें", "profile.language": "भाषा", "profile.store": "स्टोर · फ़्रेम और इफ़ेक्ट",
    "profile.bag": "मेरा बैग", "profile.games": "कैसीनो और मिनी गेम्स", "profile.support": "सहायता",
    "profile.favorites": "मित्र और पसंदीदा", "profile.settings": "सेटिंग्स", "profile.signout": "साइन आउट", "profile.coins": "सिक्के", "profile.new_badge": "नया",
    "common.save": "सहेजें", "common.cancel": "रद्द करें", "common.send": "भेजें", "common.close": "बंद करें", "common.back": "वापस",
    "common.loading": "लोड हो रहा है…", "common.online": "ऑनलाइन", "common.offline": "ऑफलाइन", "common.live": "लाइव", "common.free": "मुफ़्त",
    "discover.title": "मॉडल खोजें", "discover.search": "नाम से खोजें…", "discover.no_models": "अभी कोई मॉडल नहीं।",
    "live.title": "लाइव प्रसारण", "live.no_lives": "अभी कोई लाइव नहीं है।",
    "messages.title": "संदेश", "messages.no_conversations": "अभी कोई बातचीत नहीं।",
    "chat.say_hi": "हैलो कहें 💬", "chat.type_message": "संदेश लिखें…",
    "wallet.title": "वॉलेट", "wallet.balance": "बैलेंस", "wallet.buy_coins": "सिक्के खरीदें",
    "nav.home": "होम", "nav.latest": "नए पोस्ट", "model.nav.payouts": "भुगतान", "model.nav.more": "और", "model.tab.info": "जानकारी", "model.tab.moments": "पल", "model.field.display_name": "डिस्प्ले नाम", "model.field.bio": "बायो", "model.field.private_price": "प्राइवेट शो कीमत (सिक्के/मिन)", "model.field.add_photo": "फ़ोटो जोड़ें", "model.field.photo_gallery": "फ़ोटो गैलरी", "model.field.upload_hint": "डिवाइस से अपलोड करें · मुख्य फ़ोटो बनाने के लिए किसी पर टैप करें", "model.field.max_private": "अधिकतम कीमत: 240 सिक्के/मिन", "model.field.earn_hint": "आप हर सिक्के का 50 % कमाते हैं। मानक: 120 सिक्के/मिन.",
    "model.overview.available_balance": "उपलब्ध बैलेंस", "model.overview.usd_ready": "USD निकालने के लिए तैयार", "model.overview.request_payout": "पेआउट का अनुरोध करें", "model.stat.calls": "कॉल", "model.stat.minutes": "मिनट", "model.stat.gifts": "गिफ़्ट", "model.more.activity": "गतिविधि", "model.more.notices": "सूचनाएँ", "model.more.gifts_received": "प्राप्त गिफ़्ट", "model.more.history": "कॉल और गिफ़्ट इतिहास", "model.more.blocked_users": "ब्लॉक किए उपयोगकर्ता", "model.more.studio_group": "स्टूडियो", "model.more.timeline_studio": "टाइमलाइन स्टूडियो", "model.more.account_group": "खाता", "model.notices.title": "एडमिन सूचनाएँ", "model.notices.hint": "प्लेटफ़ॉर्म टीम के आधिकारिक संदेश.", "model.notices.empty": "अभी कोई सूचना नहीं.", "model.blocked.title": "ब्लॉक किए उपयोगकर्ता", "model.blocked.hint": "वे आपको संदेश या कॉल नहीं कर सकते.", "model.blocked.empty": "आपने किसी को ब्लॉक नहीं किया.", "model.blocked.unblock": "अनब्लॉक", "model.payouts.method_title": "पेआउट तरीका", "model.payouts.history_title": "पेआउट इतिहास",
  
  
  },
  id: {
    "nav.live": "Langsung", "nav.discover": "Jelajah", "nav.match": "Match", "nav.chat": "Chat", "nav.me": "Saya",
    "profile.topup": "Isi ulang koin", "profile.language": "Bahasa", "profile.store": "Toko · bingkai & efek",
    "profile.bag": "Tas saya", "profile.games": "Kasino & mini game", "profile.support": "Bantuan",
    "profile.favorites": "Teman & favorit", "profile.settings": "Pengaturan", "profile.signout": "Keluar", "profile.coins": "koin", "profile.new_badge": "BARU",
    "common.save": "Simpan", "common.cancel": "Batal", "common.send": "Kirim", "common.close": "Tutup", "common.back": "Kembali",
    "common.loading": "Memuat…", "common.online": "Online", "common.offline": "Offline", "common.live": "LIVE", "common.free": "GRATIS",
    "discover.title": "Jelajah model", "discover.search": "Cari nama…", "discover.no_models": "Belum ada model.",
    "live.title": "Siaran langsung", "live.no_lives": "Belum ada yang siaran.",
    "messages.title": "Pesan", "messages.no_conversations": "Belum ada percakapan.",
    "chat.say_hi": "Sapa 💬", "chat.type_message": "Ketik pesan…",
    "wallet.title": "Dompet", "wallet.balance": "Saldo", "wallet.buy_coins": "Beli koin",
    "nav.home": "Beranda", "nav.latest": "Terbaru", "model.nav.payouts": "Pembayaran", "model.nav.more": "Lainnya", "model.tab.info": "Info", "model.tab.moments": "Momen", "model.field.display_name": "NAMA TAMPILAN", "model.field.bio": "BIO", "model.field.private_price": "HARGA SHOW PRIVAT (KOIN/MENIT)", "model.field.add_photo": "Tambah foto", "model.field.photo_gallery": "Galeri", "model.field.upload_hint": "Unggah dari perangkat · Ketuk foto untuk jadikan foto profil", "model.field.max_private": "Harga maksimum: 240 koin/menit", "model.field.earn_hint": "Anda mendapatkan 50% dari setiap koin. Standar: 120 koin/menit.",
    "model.overview.available_balance": "Saldo tersedia", "model.overview.usd_ready": "USD siap ditarik", "model.overview.request_payout": "Minta pembayaran", "model.stat.calls": "Panggilan", "model.stat.minutes": "Menit", "model.stat.gifts": "Hadiah", "model.more.activity": "Aktivitas", "model.more.notices": "Notifikasi", "model.more.gifts_received": "Hadiah diterima", "model.more.history": "Riwayat panggilan & hadiah", "model.more.blocked_users": "Pengguna diblokir", "model.more.studio_group": "Studio", "model.more.timeline_studio": "Studio timeline", "model.more.account_group": "Akun", "model.notices.title": "Notifikasi admin", "model.notices.hint": "Pesan resmi dari tim.", "model.notices.empty": "Belum ada notifikasi.", "model.blocked.title": "Pengguna diblokir", "model.blocked.hint": "Mereka tidak bisa mengirim pesan atau menelepon.", "model.blocked.empty": "Belum ada yang diblokir.", "model.blocked.unblock": "Buka blokir", "model.payouts.method_title": "Metode pembayaran", "model.payouts.history_title": "Riwayat pembayaran",
  
  
  },
  zh: {
    "nav.live": "直播", "nav.discover": "发现", "nav.match": "配对", "nav.chat": "聊天", "nav.me": "我",
    "profile.topup": "充值金币", "profile.language": "语言", "profile.store": "商店 · 头像框和特效",
    "profile.bag": "我的背包", "profile.games": "娱乐场和小游戏", "profile.support": "客服支持",
    "profile.favorites": "好友和收藏", "profile.settings": "设置", "profile.signout": "退出登录", "profile.coins": "金币", "profile.new_badge": "新",
    "common.save": "保存", "common.cancel": "取消", "common.send": "发送", "common.close": "关闭", "common.back": "返回",
    "common.loading": "加载中…", "common.online": "在线", "common.offline": "离线", "common.live": "直播", "common.free": "免费",
    "discover.title": "发现模特", "discover.search": "按名字搜索…", "discover.no_models": "暂无模特。",
    "live.title": "正在直播", "live.no_lives": "目前无人直播。",
    "messages.title": "消息", "messages.no_conversations": "还没有会话。",
    "chat.say_hi": "打个招呼 💬", "chat.type_message": "输入消息…",
    "wallet.title": "钱包", "wallet.balance": "余额", "wallet.buy_coins": "购买金币",
    "nav.home": "首页", "nav.latest": "最新", "model.nav.payouts": "提现", "model.nav.more": "更多", "model.tab.info": "信息", "model.tab.moments": "时刻", "model.field.display_name": "显示名称", "model.field.bio": "个人简介", "model.field.private_price": "私密秀价格（金币/分钟）", "model.field.add_photo": "添加照片", "model.field.photo_gallery": "照片墙", "model.field.upload_hint": "从设备上传 · 点按照片设为主头像", "model.field.max_private": "最高价格：240 金币/分钟", "model.field.earn_hint": "每枚金币你收入 50%。标准：120 金币/分钟。",
    "model.overview.available_balance": "可用余额", "model.overview.usd_ready": "USD 可提现", "model.overview.request_payout": "申请提现", "model.stat.calls": "通话", "model.stat.minutes": "分钟", "model.stat.gifts": "礼物", "model.more.activity": "动态", "model.more.notices": "通知", "model.more.gifts_received": "收到的礼物", "model.more.history": "通话与礼物记录", "model.more.blocked_users": "被封禁用户", "model.more.studio_group": "工作台", "model.more.timeline_studio": "动态工作台", "model.more.account_group": "账户", "model.notices.title": "管理员通知", "model.notices.hint": "来自平台团队的官方消息。", "model.notices.empty": "暂无管理员通知。", "model.blocked.title": "被封禁用户", "model.blocked.hint": "他们无法给你发信息或来电。", "model.blocked.empty": "你还没有封禁任何人。", "model.blocked.unblock": "解除封禁", "model.payouts.method_title": "提现方式", "model.payouts.history_title": "提现记录",
  
  
  },
  ja: {
    "nav.live": "ライブ", "nav.discover": "発見", "nav.match": "マッチ", "nav.chat": "チャット", "nav.me": "自分",
    "profile.topup": "コインをチャージ", "profile.language": "言語", "profile.store": "ストア · フレーム & エフェクト",
    "profile.bag": "マイバッグ", "profile.games": "カジノ & ミニゲーム", "profile.support": "サポート",
    "profile.favorites": "友達 & お気に入り", "profile.settings": "設定", "profile.signout": "サインアウト", "profile.coins": "コイン", "profile.new_badge": "NEW",
    "common.save": "保存", "common.cancel": "キャンセル", "common.send": "送信", "common.close": "閉じる", "common.back": "戻る",
    "common.loading": "読み込み中…", "common.online": "オンライン", "common.offline": "オフライン", "common.live": "ライブ", "common.free": "無料",
    "discover.title": "モデルを見つける", "discover.search": "名前で検索…", "discover.no_models": "モデルはまだいません。",
    "live.title": "ライブ配信", "live.no_lives": "現在ライブ配信中の人はいません。",
    "messages.title": "メッセージ", "messages.no_conversations": "まだ会話はありません。",
    "chat.say_hi": "こんにちは 💬", "chat.type_message": "メッセージを入力…",
    "wallet.title": "ウォレット", "wallet.balance": "残高", "wallet.buy_coins": "コインを購入",
    "nav.home": "ホーム", "nav.latest": "最新", "model.nav.payouts": "支払い", "model.nav.more": "その他", "model.tab.info": "情報", "model.tab.moments": "モーメント", "model.field.display_name": "表示名", "model.field.bio": "バイオ", "model.field.private_price": "プライベート料金（コイン/分）", "model.field.add_photo": "写真を追加", "model.field.photo_gallery": "ギャラリー", "model.field.upload_hint": "端末からアップロード · 写真をタップしてメインに設定", "model.field.max_private": "上限価格: 240 コイン/分", "model.field.earn_hint": "各コインの 50 % があなたに。標準: 120 コイン/分。",
    "model.overview.available_balance": "利用可能残高", "model.overview.usd_ready": "USD 出金可能", "model.overview.request_payout": "出金をリクエスト", "model.stat.calls": "通話", "model.stat.minutes": "分", "model.stat.gifts": "ギフト", "model.more.activity": "アクティビティ", "model.more.notices": "お知らせ", "model.more.gifts_received": "受け取ったギフト", "model.more.history": "通話とギフトの履歴", "model.more.blocked_users": "ブロック済みユーザー", "model.more.studio_group": "スタジオ", "model.more.timeline_studio": "タイムラインスタジオ", "model.more.account_group": "アカウント", "model.notices.title": "運営からのお知らせ", "model.notices.hint": "プラットフォーム公式メッセージ。", "model.notices.empty": "お知らせはまだありません。", "model.blocked.title": "ブロック済みユーザー", "model.blocked.hint": "メッセージや通話ができません。", "model.blocked.empty": "まだブロックしていません。", "model.blocked.unblock": "ブロック解除", "model.payouts.method_title": "出金方法", "model.payouts.history_title": "出金履歴",
  
  
  },
  ko: {
    "nav.live": "라이브", "nav.discover": "탐색", "nav.match": "매치", "nav.chat": "채팅", "nav.me": "나",
    "profile.topup": "코인 충전", "profile.language": "언어", "profile.store": "상점 · 프레임 & 효과",
    "profile.bag": "내 가방", "profile.games": "카지노 & 미니게임", "profile.support": "지원",
    "profile.favorites": "친구 및 즐겨찾기", "profile.settings": "설정", "profile.signout": "로그아웃", "profile.coins": "코인", "profile.new_badge": "새로움",
    "common.save": "저장", "common.cancel": "취소", "common.send": "보내기", "common.close": "닫기", "common.back": "뒤로",
    "common.loading": "로딩 중…", "common.online": "온라인", "common.offline": "오프라인", "common.live": "라이브", "common.free": "무료",
    "discover.title": "모델 탐색", "discover.search": "이름으로 검색…", "discover.no_models": "아직 모델이 없어요.",
    "live.title": "라이브 방송", "live.no_lives": "지금 라이브 중인 사람이 없습니다.",
    "messages.title": "메시지", "messages.no_conversations": "아직 대화가 없습니다.",
    "chat.say_hi": "인사하기 💬", "chat.type_message": "메시지 입력…",
    "wallet.title": "지갑", "wallet.balance": "잔액", "wallet.buy_coins": "코인 구매",
    "nav.home": "홈", "nav.latest": "최신", "model.nav.payouts": "정산", "model.nav.more": "더보기", "model.tab.info": "정보", "model.tab.moments": "모먼트", "model.field.display_name": "표시 이름", "model.field.bio": "자기소개", "model.field.private_price": "프라이빗 쇼 요금 (코인/분)", "model.field.add_photo": "사진 추가", "model.field.photo_gallery": "사진 갤러리", "model.field.upload_hint": "기기에서 업로드 · 사진을 눌러 대표 사진으로 설정", "model.field.max_private": "최대 가격: 240 코인/분", "model.field.earn_hint": "코인마다 50 %를 받아요. 기본: 120 코인/분.",
    "model.overview.available_balance": "사용 가능 잔액", "model.overview.usd_ready": "USD 출금 가능", "model.overview.request_payout": "정산 요청", "model.stat.calls": "통화", "model.stat.minutes": "분", "model.stat.gifts": "선물", "model.more.activity": "활동", "model.more.notices": "공지", "model.more.gifts_received": "받은 선물", "model.more.history": "통화·선물 내역", "model.more.blocked_users": "차단된 사용자", "model.more.studio_group": "스튜디오", "model.more.timeline_studio": "타임라인 스튜디오", "model.more.account_group": "계정", "model.notices.title": "관리자 공지", "model.notices.hint": "공식 메시지입니다.", "model.notices.empty": "공지가 없습니다.", "model.blocked.title": "차단된 사용자", "model.blocked.hint": "메시지 또는 통화가 불가합니다.", "model.blocked.empty": "차단한 사용자가 없습니다.", "model.blocked.unblock": "차단 해제", "model.payouts.method_title": "정산 방법", "model.payouts.history_title": "정산 내역",
  
  
  },
  nl: {
    "nav.live": "Live", "nav.discover": "Ontdek", "nav.match": "Match", "nav.chat": "Chat", "nav.me": "Ik",
    "profile.topup": "Munten opwaarderen", "profile.language": "Taal", "profile.store": "Winkel · frames & effecten",
    "profile.bag": "Mijn tas", "profile.games": "Casino & minigames", "profile.support": "Support",
    "profile.favorites": "Vrienden & favorieten", "profile.settings": "Instellingen", "profile.signout": "Afmelden", "profile.coins": "munten", "profile.new_badge": "NIEUW",
    "common.save": "Opslaan", "common.cancel": "Annuleren", "common.send": "Verzenden", "common.close": "Sluiten", "common.back": "Terug",
    "common.loading": "Laden…", "common.online": "Online", "common.offline": "Offline", "common.live": "LIVE", "common.free": "GRATIS",
    "discover.title": "Ontdek modellen", "discover.search": "Zoek op naam…", "discover.no_models": "Nog geen modellen.",
    "live.title": "Live-uitzendingen", "live.no_lives": "Niemand is nu live.",
    "messages.title": "Berichten", "messages.no_conversations": "Nog geen gesprekken.",
    "chat.say_hi": "Zeg hallo 💬", "chat.type_message": "Typ een bericht…",
    "wallet.title": "Portemonnee", "wallet.balance": "Saldo", "wallet.buy_coins": "Munten kopen",
    "nav.home": "Home", "nav.latest": "Nieuw", "model.nav.payouts": "Uitbetalingen", "model.nav.more": "Meer", "model.tab.info": "Info", "model.tab.moments": "Momenten", "model.field.display_name": "WEERGAVENAAM", "model.field.bio": "BIO", "model.field.private_price": "PRIVÉ SHOW-PRIJS (MUNTEN/MIN)", "model.field.add_photo": "Foto toevoegen", "model.field.photo_gallery": "Fotogalerij", "model.field.upload_hint": "Upload vanaf apparaat · Tik op een foto om deze als hoofdfoto in te stellen", "model.field.max_private": "Max prijs: 240 munten/min", "model.field.earn_hint": "Je verdient 50 % van elke munt. Standaard: 120 munten/min.",
    "model.overview.available_balance": "Beschikbaar saldo", "model.overview.usd_ready": "USD klaar voor uitbetaling", "model.overview.request_payout": "Uitbetaling aanvragen", "model.stat.calls": "Gesprekken", "model.stat.minutes": "Minuten", "model.stat.gifts": "Geschenken", "model.more.activity": "Activiteit", "model.more.notices": "Meldingen", "model.more.gifts_received": "Ontvangen geschenken", "model.more.history": "Gesprek- & geschenkhistorie", "model.more.blocked_users": "Geblokkeerde gebruikers", "model.more.studio_group": "Studio", "model.more.timeline_studio": "Tijdlijn-studio", "model.more.account_group": "Account", "model.notices.title": "Admin-meldingen", "model.notices.hint": "Officiële berichten van het team.", "model.notices.empty": "Nog geen meldingen.", "model.blocked.title": "Geblokkeerde gebruikers", "model.blocked.hint": "Ze kunnen je niet berichten of bellen.", "model.blocked.empty": "Nog niemand geblokkeerd.", "model.blocked.unblock": "Deblokkeren", "model.payouts.method_title": "Uitbetalingsmethode", "model.payouts.history_title": "Uitbetalingsgeschiedenis",
  
  
  },
  pl: {
    "nav.live": "Na żywo", "nav.discover": "Odkryj", "nav.match": "Match", "nav.chat": "Czat", "nav.me": "Ja",
    "profile.topup": "Doładuj monety", "profile.language": "Język", "profile.store": "Sklep · ramki i efekty",
    "profile.bag": "Mój plecak", "profile.games": "Kasyno i minigry", "profile.support": "Wsparcie",
    "profile.favorites": "Znajomi i ulubione", "profile.settings": "Ustawienia", "profile.signout": "Wyloguj", "profile.coins": "monet", "profile.new_badge": "NOWE",
    "common.save": "Zapisz", "common.cancel": "Anuluj", "common.send": "Wyślij", "common.close": "Zamknij", "common.back": "Wróć",
    "common.loading": "Ładowanie…", "common.online": "Online", "common.offline": "Offline", "common.live": "NA ŻYWO", "common.free": "DARMOWE",
    "discover.title": "Odkryj modelki", "discover.search": "Szukaj po imieniu…", "discover.no_models": "Brak modelek.",
    "live.title": "Transmisje na żywo", "live.no_lives": "Nikt teraz nie nadaje.",
    "messages.title": "Wiadomości", "messages.no_conversations": "Brak rozmów.",
    "chat.say_hi": "Przywitaj się 💬", "chat.type_message": "Napisz wiadomość…",
    "wallet.title": "Portfel", "wallet.balance": "Saldo", "wallet.buy_coins": "Kup monety",
    "nav.home": "Start", "nav.latest": "Najnowsze", "model.nav.payouts": "Wypłaty", "model.nav.more": "Więcej", "model.tab.info": "Info", "model.tab.moments": "Momenty", "model.field.display_name": "NAZWA WYŚWIETLANA", "model.field.bio": "BIO", "model.field.private_price": "CENA POKAZU PRYWATNEGO (MONETY/MIN)", "model.field.add_photo": "Dodaj zdjęcie", "model.field.photo_gallery": "Galeria", "model.field.upload_hint": "Prześlij z urządzenia · Kliknij zdjęcie, aby ustawić jako główne", "model.field.max_private": "Maks. cena: 240 monet/min", "model.field.earn_hint": "Zarabiasz 50 % z każdej monety. Standard: 120 monet/min.",
    "model.overview.available_balance": "Dostępne saldo", "model.overview.usd_ready": "USD gotowe do wypłaty", "model.overview.request_payout": "Poproś o wypłatę", "model.stat.calls": "Połączenia", "model.stat.minutes": "Minuty", "model.stat.gifts": "Prezenty", "model.more.activity": "Aktywność", "model.more.notices": "Powiadomienia", "model.more.gifts_received": "Otrzymane prezenty", "model.more.history": "Historia połączeń i prezentów", "model.more.blocked_users": "Zablokowani", "model.more.studio_group": "Studio", "model.more.timeline_studio": "Studio publikacji", "model.more.account_group": "Konto", "model.notices.title": "Powiadomienia admina", "model.notices.hint": "Oficjalne wiadomości zespołu.", "model.notices.empty": "Brak powiadomień.", "model.blocked.title": "Zablokowani", "model.blocked.hint": "Nie mogą pisać ani dzwonić.", "model.blocked.empty": "Nikogo nie zablokowałaś.", "model.blocked.unblock": "Odblokuj", "model.payouts.method_title": "Metoda wypłaty", "model.payouts.history_title": "Historia wypłat",
  
  
  },
};

const LangContext = createContext({ lang: "en", setLang: () => {}, t: (k, def) => def || k });

export function LangProvider({ children }) {
  const [lang, setLangState] = useState(() => localStorage.getItem("preferred_lang") || "en");

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === "preferred_lang" && e.newValue) setLangState(e.newValue);
    };
    const onCustom = (e) => setLangState(e.detail || localStorage.getItem("preferred_lang") || "en");
    window.addEventListener("storage", onStorage);
    window.addEventListener("gm:lang-change", onCustom);
    // Reflect language on <html>
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("gm:lang-change", onCustom);
    };
  }, [lang]);

  const setLang = (code) => {
    localStorage.setItem("preferred_lang", code);
    setLangState(code);
    try { window.dispatchEvent(new CustomEvent("gm:lang-change", { detail: code })); } catch {}
  };

  const t = useMemo(() => {
    const dict = DICTIONARY[lang] || {};
    return (key, defaultString) => {
      if (dict[key]) return dict[key];
      return defaultString ?? key;
    };
  }, [lang]);

  const value = useMemo(() => ({ lang, setLang, t }), [lang, t]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useT() {
  return useContext(LangContext);
}
