# Kolejne funkcje terminala

Praca w kolejnych, sprawdzanych partiach. Funkcje korzystają z istniejących uprawnień i API.

- [x] Historia zmian dostawy i przejścia do dostaw powiązanych.
- [x] Podgląd palety: stan, masa, plomba, zawartość, historia i przejście do skanowania.
- [x] Lista wyjątków kuriera: zaległe dostawy, nieudane próby, limity i niepewne cele.
- [x] Raporty niezgodności załadunku i palety do ręcznego udostępnienia.
- [x] Robocze komentarze do dostawy zachowywane po restarcie i błędzie sieci.
- [x] Wyszukiwanie skanów i wyników w lokalnej historii oraz kolejce.
- [x] Wyszukiwanie punktów odbioru według odległości od operatora.
- [x] Ochrona przed ponownym skanowaniem kodu oczekującego już w kolejce wysyłki.
- [x] Diagnostyka terminala i raport dla wsparcia bez danych uwierzytelniających.
- [x] Magazynowa kontrola statusów partii paczek, z raportem i zachowaniem listy kodów.
- [x] Dostawy do wybranego punktu oraz godziny w strefie czasu punktu.
- [x] Ulubione punkty odbioru zapisywane osobno dla operatora i serwera.
- [x] Wklejanie list do 500 numerów do kontroli partii, z raportem duplikatów.
- [x] Raport podsumowania dnia do ręcznego udostępnienia.
- [x] Przegląd roboczych notatek dostaw, z wykrywaniem nieczytelnych zapisów i licznikiem w podsumowaniu dnia.
- [x] Szybkie zgłaszanie braków z kontroli załadunku i palety.
- [x] Ustawianie przystanku jako następnego i odkładanie go na koniec trasy.
- [x] Podgląd zapisanego podpisu terminala na karcie dostawy, bez wykonywania dowolnego SVG.
- [x] Cztery konfigurowalne skróty operatora na ekranie głównym.
- [x] Wyszukiwanie dostaw po referencji klienta oraz referencje na trasie offline.
- [x] Dzisiejsze godziny punktu z wyjątkami kalendarzowymi.
- [x] Raport listy dostaw zgodny z bieżącą zakładką, wyszukiwaniem i filtrami.
- [x] Filtrowanie wyników procesu, raport, przejście do palety i odświeżanie procesu w toku.
- [x] Szablony opisów problemów do ręcznego uzupełniania zgłoszeń.
- [x] Punkty odbioru offline: adresy i kontakty z bieżącego dnia, bez uznawania godzin za aktualne.
- [x] Widoczny podpis w przywróconej wysyłce doręczenia i po zmianie trybu skanera.
- [x] Osobne przejścia do palety i jej paczek z lokalnej historii, bez zgadywania typu numeru.
- [x] Wstrzymanie i wznowienie kontroli partii, z zachowaniem wyboru po restarcie.
- [x] Nowe numery przesyłek zwrotnych zapisane osobno, wyszukiwane i otwierane z lokalnej historii.
- [x] Postęp pobierania dużych list i zatrzymywanie kolejnych żądań nieaktualnego widoku.
- [x] Wyszukiwanie i skanowanie paczki na trasie, z zachowaniem pełnych przystanków i kolejności.
- [x] Zachowanie skanu załadunku przed odpowiedzią serwera, ponawianie zapisu i ochrona nieczytelnych danych.
- [x] Zbiorcze uwagi o pojeździe i terminach uprawnień, raport oraz odświeżanie danych przy powrocie.
- [x] Wyszukiwanie i filtrowanie list kontroli załadunku oraz doładowywanie pozycji dużego manifestu.
- [x] Wyszukiwanie i skanowanie w moich procesach, filtry trybu i wyniku, raport z zakresem pobranych stron.
- [x] Podgląd oryginalnych opcji wysyłki w kolejce oraz raport wybranych pełnych wysyłek bez podpisów i tokenów.
- [x] Wstrzymywanie automatycznych ponowień kolejki, zapamiętanie wyboru i spójny stan na ekranach terminala.
- [x] Godziny i dane docelowego punktu dostępne bezpośrednio z przystanku trasy, także z zapisanej trasy offline.
- [x] Ostatnie 20 sprawdzonych numerów paczek dla operatora i serwera, ponowne pobranie danych i świadome czyszczenie listy.
- [x] Rozwijanie całej otrzymanej historii zdarzeń przesyłki, z widoczną liczbą wyświetlonych pozycji.
- [x] Wyszukiwanie i filtrowanie historii zgłoszeń według stanu, kategorii i krytycznego priorytetu oraz raport zapisanej historii.
- [x] Odczyt całej historii zgłoszeń z postępem, wykrywaniem powtórzonych stron i ochroną przed uzupełnieniem innej przesyłki.
- [x] Wyszukiwanie w kontroli partii i filtrowanie ostatniego oddziału, z raportem zgodnym z filtrami.
- [x] Ochrona zapisanych kontroli partii i palety przed nadpisaniem po błędzie odczytu lub nieczytelnych danych.
- [x] Kontrola palety offline z kompletnej kopii na dziś, bez potwierdzania zgodności online z zapisanych danych.
- [x] Moje przypisane zgłoszenia: pełna lista, priorytety, wyszukiwanie skanem, filtry i raport zgodny z wyborem.
- [x] Karta konkretnej przypisanej sprawy z komentarzem, ponowną kontrolą właściciela i stanu oraz ochroną przed nieświadomym ponowieniem zapisu.
- [x] Odczyt aktywnych i krytycznych przypisanych spraw w podsumowaniu dnia i jego raporcie, z rozróżnieniem niezweryfikowanego stanu.
- [x] Sposób i data rozwiązania zgłoszenia oraz ostatnia aktywność, z obsługą ponownie otwartych spraw.
- [x] Robocze komentarze zgłoszeń zachowywane po restarcie, osobno dla operatora, serwera i sprawy.
- [x] Potwierdzony lokalny zapis oznaczenia próby przed wysyłką i ochrona przed automatycznym powieleniem po niepewnej odpowiedzi.
- [x] Wspólny przegląd notatek dostaw i zgłoszeń, z filtrem wcześniejszych prób wymagających sprawdzenia historii.
- [x] Liczba roboczych komentarzy i niepewnych prób w podsumowaniu dnia oraz jego raporcie.

- [x] Spójny jasny motyw całej aplikacji: typografia, karty, formularze, filtry, komunikaty i nawigacja.
- [x] Nowy pulpit z szybką trasą i załadunkiem, sekcjami narzędzi oraz odświeżone logowanie i aktywacja.
- [x] Kolory skanera, podpisu, czatu i ustawień dostosowane do jasnego tła; czytelne błędy i obszary dotykowe.

- [x] Przebudowa struktury aplikacji na pięć zakładek z zachowaniem adresów ekranów i kontekstu powrotu.
- [x] Zadaniowy ekran Dzisiaj: przed trasą, w trasie i po trasie, po jednej głównej akcji.
- [x] Lista przystanków z rozwijanymi paczkami i osobnym trybem ustawiania kolejności.
- [x] Karta dostawy z doręczeniem przy odbiorcy, rozwijane inne wyniki, metadane i historia.
- [x] Menu skanowania według zadania, centrum narzędzi i filtry dostępne na żądanie.
- [x] Postęp załadunku ze stałym przyciskiem weryfikacji przed wyjazdem.

- [x] Prywatne wskazówki do stałych adresów: zapis offline, przegląd i wyszukiwanie, dostęp z trasy i dostawy.
- [x] Ochrona wskazówek przed nadpisaniem po błędzie odczytu, zmianie w innym widoku i niezgodnym adresie.
- [x] Gotowe opisy prób doręczenia, z zachowaniem treści operatora i limitu 500 znaków.
- [x] Karta wizyty do ręcznego udostępnienia, bez prywatnych wskazówek i podpisów.

- [x] Plan trasy według pilności: terminy, do 60 minut, uwagi, brakujące i nieczytelne daty oraz punkty odbioru.
- [x] Żywe przeliczanie terminów według czasu telefonu bez dodatkowego odpytywania API.
- [x] Przegląd i świadome zastosowanie kolejności pełnej trasy według najwcześniejszych planowanych terminów.
- [x] Raport wybranych pełnych przystanków z filtrem, źródłem offline i strefą czasu, bez prywatnych wskazówek.

- [x] Centrum komunikatów z rzeczywistego `/announcements/current`: priorytety, wyszukiwanie i lokalny stan przeczytanej wersji.
- [x] Odczyt rzeczywistego `/maintenance`, osobne błędy źródeł i brak trwałego zapisywania treści komunikatów.

## Cykl obsługi zgłoszenia potwierdzony w backendzie

- [x] Rozwiązywanie własnych przypisanych zgłoszeń — `/incidents/{id}/resolve`, z wymaganą notatką i kontrolą skutków rozwiązania.
- [x] Ponowne otwieranie własnych rozwiązanych spraw — `/incidents/{id}/reopen`, z powodem i sprawdzeniem aktualnego stanu.

Źródła: kontrolery `AnnouncementController`, `MaintenanceStatusController`, `IncidentController`,
model `Incident` i adapter `IncidentShipmentServiceAdapter` w backendzie. Rozwiązania zgłoszeń mogą
uruchamiać zmianę stanu przesyłki; terminal udostępnia 12 sposobów zamknięcia bez automatycznej zmiany stanu paczki.
Decyzje mają lokalny szkic, wymagają potwierdzenia i świeżego odczytu przypisania.
Niepewna odpowiedź blokuje ponowienie do świadomego sprawdzenia historii.

Zakończone wcześniej: kontrola załadunku i palety, zgłoszenia problemów ze zdjęciami,
trasa offline, podsumowanie dnia, pełna lista dostaw z wyszukiwaniem i filtrami.


## Kontrola kodów rejonu

- [x] Odczyt rejonu wyłącznie z konfiguracji własnego kuriera, z kontrolą zgodności ID i kodu profilu.
- [x] Porównanie kodów pełnej trasy zgodnie z `DeliveryArea.coversPostalCode`: zgodne, spoza listy, brakujące i brak rejonu.
- [x] Lista uwag z przejściem do dostawy, osobne daty źródeł i jawny znacznik trasy offline.

Źródła: `SupplierController.getOneByCode`, `SupplierApi.deliveryArea`,
`DeliveryArea.coversPostalCode` w `SupplierServiceManagement`.

## Dalsze kierunki po analizie kontraktów

- [ ] Obsługa rozwiązań zgłoszenia uruchamiających zwrot, utratę lub doręczenie — wymaga osobnego przebiegu pokazującego skutki dla paczki.
- [ ] Przekazanie dostawy innemu kurierowi — przed wdrożeniem trzeba połączyć politykę konfiguracji kuriera, uprawnienia i świeże sprawdzenie przypisania.
- [ ] Dokumenty przesyłki dla kuriera — obecne endpointy listy i pobierania wymagają uprawnień administratora lub kierownika; sam upload zdjęcia ma uprawnienie kuriera.
