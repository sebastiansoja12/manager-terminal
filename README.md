# Manager Terminal

Aplikacja mobilna (Expo / React Native) działająca jak terminal kuriera lub pracownika magazynu.
Skanuje kody paczek (aparatem lub skanerem sprzętowym w trybie klawiatury) i wysyła je do managera
przez endpoint SOAP `LogisticsOrchestrator` (`/ws`).

## Tryby skanowania

| Tryb      | Request SOAP                       | Kod                    |
|-----------|------------------------------------|------------------------|
| Odbiór    | `CollectRequest`                   | numer śledzenia        |
| Paleta    | `PalletScanRequest`                | numer palety (1 szt.)  |
| Rozładunek | `PalletUnloadRequest`             | numer palety (1 szt.), skan w oddziale docelowym palety |
| Zwrot     | `TerminalRequest` / `RETURN`       | numer śledzenia + token zwrotu |
| Odmowa    | `TerminalRequest` / `REJECT`       | numer śledzenia + powód |
| Nieobecny | `TerminalRequest` / `MISS`         | numer śledzenia |
| Doręczenie | `HandoverRequest`                 | numer śledzenia + imię i nazwisko odbiorcy, podpis na ekranie (SVG) |

W zwrocie, odmowie i nieobecnym terminal wysyła `TrackingNumber`, a manager sam ustala `ShipmentID`
(`LogisticsDispatchAdapter` → `ShipmentIdentificationPort`). Nieznany numer kończy się faultem SOAP dla całej wysyłki.

Doręczenie zamyka dostawę przesyłki. Podpis jest obowiązkowy, gdy kurier ma włączone „Wymagaj podpisu odbiorcy” w ustawieniach; po podpisie wymagane jest też imię i nazwisko odbiorcy.

Schemat: `managerv2/LogisticsOrchestrator/LogisticsOrchestratorApi/src/main/resources/xsd/terminal-request.xsd`.

## Przepływ

1. **Parowanie (raz)** – użytkownik w panelu managera otwiera „Moje urządzenie” → „Sparuj telefon”
   (`POST /devices/current-user/pairing-codes`) i skanuje jednorazowy kod QR (adres serwera + kod). Aplikacja wysyła
   `POST /internal/device-activations` z kodem, identyfikatorem instalacji (Android ID / identyfikator dostawcy iOS)
   i danymi telefonu. Jeśli operator nie ma jeszcze urządzenia z tym identyfikatorem, manager tworzy osobiste
   urządzenie MOBILE użytkownika; jeśli ma – paruje je (urządzenie osobiste przechodzi na skanującego użytkownika).
   Kody dla urządzeń wspólnych dalej generuje administrator w „Aktywacji terminali”. Zwrócony `PairKey` (domyślnie ważny 180 dni)
   jest trzymany w `expo-secure-store`. Przy starcie i powrocie do aplikacji idzie heartbeat
   `POST /internal/device-pairing-verifications/heartbeats` z wersją aplikacji, producentem, modelem i systemem
   telefonu (`expo-device`, `expo-application`); odpowiedź 401 oznacza
   wyrejestrowanie urządzenia i powrót do aktywacji.
2. **Logowanie operatora (na zmianę)** – `GET /auth/csrf`, `POST /auth/login` (cookies + nagłówek `X-XSRF-TOKEN`),
   `GET /auth/me`, a potem `POST /devices/current-user/sessions` z nagłówkiem `X-DEVICE-PAIR-KEY`.
   Urządzenie osobiste przyjmuje tylko swojego właściciela, wspólne – każdego użytkownika z oddziału urządzenia.
   Wylogowanie (`DELETE /devices/current-user/sessions`) kończy tylko sesję operatora; urządzenie zostaje aktywne.
3. **Skanowanie** – kody trafiają do lokalnej kolejki (przetrwa restart aplikacji), duplikaty są odrzucane.
4. **Wysyłka** – `POST /ws` z kopertą SOAP. Wyniki per paczka są pokazywane na ekranie i zapisywane w historii.
   Przy błędzie sieci/serwera kody zostają w kolejce; przy błędnym `PairKey` aplikacja wraca do aktywacji,
   a gdy manager zgłosi brak zalogowanego operatora – do logowania.

## Ekran startowy

Interfejs jest podzielony na pięć zakładek: **Dzisiaj**, **Trasa**, **Skanuj**, **Sprawy** i **Więcej**.
Zakładki zachowują własny stan. Karty dostaw, skaner i pozostałe szczegóły otwierają się nad nimi;
powrót prowadzi do poprzedniej zakładki. Dotychczasowe adresy ekranów i odnośniki nadal działają.

**Dzisiaj** pokazuje połączenie oraz trzy widoki pracy: **Przed trasą**, **W trasie** i **Po trasie**.
Każdy ma jedną główną akcję: kontrolę załadunku, przystanki lub podsumowanie dnia. Przełączanie
widoku nie zmienia statusów dostaw ani nie kończy sesji. Statystyki dotyczą lokalnej historii terminala.

**Trasa** pokazuje przystanki w kolejności obsługi. Przycisk **Paczki** rozwija ich zawartość;
zmiana kolejności jest dostępna po wybraniu **Zmień kolejność**. **Skanuj** rozdziela odbiór,
doręczenie, nieudane doręczenia i palety. **Sprawy** pokazują przypisane zgłoszenia, z wyszukiwaniem,
krótkimi zakładkami stanu oraz rozwijanymi filtrami i raportem.

Narzędzia magazynowe, czat, historia, notatki, ustawienia i wylogowanie znajdują się w **Więcej**.
Skróty operatora konfiguruje się tam przez **Dostosuj szybkie skróty**; wybrane narzędzia są widoczne
na ekranie **Dzisiaj**. Wspólny styl używa jasnego tła, grafitowej zieleni i limonkowego akcentu.
Formularze, komunikaty, przyciski i nawigacja korzystają ze wspólnych komponentów.

**Sprawdź przesyłkę** wyszukuje paczkę po numerze (wpisanym lub zeskanowanym aparatem) przez
`GET /shipments/tracking-numbers/{numer}/control-center` i pokazuje status, odbiorcę, nadawcę,
dane paczki oraz historię zdarzeń.

## Komunikaty i stan systemu

Ikona informacji na ekranie **Dzisiaj** oraz pozycja w **Więcej** otwierają centrum komunikatów.
Terminal korzysta z `GET /announcements/current`, gdzie backend wybiera wiadomości dla bieżącego
konta, operatora i roli. Lista ma priorytety INFO, WARNING i CRITICAL, wyszukiwanie oraz filtr
nieprzeczytanych wersji. Treść jest wyświetlana jako tekst, bez wykonywania HTML lub odnośników.

Oznaczenie **Przeczytana wersja** zapisuje tylko identyfikator i `updatedAt` na tym urządzeniu,
osobno dla serwera i operatora. Zmieniona wersja komunikatu znów jest nieprzeczytana. To lokalne
oznaczenie, a nie potwierdzenie otrzymania zapisane w backendzie. Błąd zapisu nie oznacza wersji
jako przeczytanej; uszkodzony stan można ponownie odczytać albo jawnie wyczyścić po potwierdzeniu.
Treści komunikatów nie są zapisywane offline, zgodnie z `Cache-Control: no-store` endpointu.

`GET /maintenance` dostarcza osobny stan trybu serwisowego i jego komunikat. Wyłączenie tego trybu
nie jest potwierdzeniem sprawności wszystkich usług. Błędy obu odczytów są rozróżniane; nie tworzą
pustej listy ani fałszywego stanu „brak prac”. Dane są odczytywane po otwarciu, powrocie do aplikacji
i ręcznym odświeżeniu.

## Praca bez sieci

Gdy wysyłka nie dojdzie do managera z powodu braku połączenia lub timeoutu, kody nie wracają na listę,
tylko trafiają do **kolejki offline** (`terminal.outbox`) razem z kopią opcji (powód odmowy, token zwrotu, podpis).
Aplikacja ponawia kolejkę automatycznie co 30 s, po powrocie do aplikacji i po udanym heartbeacie. Jeśli manager
odrzuci wysyłkę (fault SOAP, wygasła sesja), wpis jest oznaczany jako „Wymaga uwagi” i czeka na decyzję:
**Ponów**, **Na listę** (przywraca kody do skanera) albo **Usuń**. Kolejkę widać w **Historii** (filtr „Kolejka”).

## Szybkie akcje

Ekran **Sprawdź przesyłkę** ma na dole przyciski **Doręcz** (dodaje numer śledzenia do trybu Doręczenie) oraz
**Nieobecny** / **Odmowa** (dodają numer śledzenia do odpowiednich trybów). Z Historii przycisk **Sprawdź** przy odrzuconym kodzie otwiera wyszukiwanie tej przesyłki.

## Moje dostawy

Lista odczytuje wszystkie strony dostaw przypisanych do bieżącego kuriera, również zakończone dostawy
i palety. Zakładki **Do zrobienia** i **Zakończone** mają liczniki pełnej pobranej listy. Wyszukiwarka
obsługuje numer paczki lub palety, odbiorcę, adres i identyfikator dostawy. Nie rozróżnia wielkości liter
ani polskich znaków. Numer można wpisać skanerem sprzętowym lub użyć **Skanuj i wyszukaj** z aparatem.
Wyszukiwanie zawęża bieżącą zakładkę; po skanie filtr dodatkowy wraca do „Wszystkie”.

Filtry **Termin dziś**, **Po terminie**, **Nieudane próby**, **Zwroty**, **Punkty i paczkomaty** oraz
**Palety** działają razem z wyszukiwaniem. Termin dzisiejszy jest liczony według lokalnej daty telefonu.
**Wyczyść** usuwa wpisaną frazę i filtr. Numery i adresy są odczytywane w partiach po 10 dostaw,
z widocznym postępem i informacją o niepełnych jeszcze wynikach. Błąd danych jednej pozycji nie usuwa
jej z listy. Odświeżenie ponawia również odczyt danych, które wcześniej się nie powiodły.

Lista i karta dostawy odświeżają się po powrocie na ekran oraz po wznowieniu aplikacji. Nieudane pobranie
listy zachowuje poprzednie dane z ostrzeżeniem i godziną aktualizacji; brak uprawnień lub przypisania konta
usuwa je z widoku. Te ekrany wymagają połączenia — zapis trasy offline pozostaje w **Mojej trasie**.

Karta dostawy używa tego samego celu co **Moja trasa**: dla punktu odbioru lub paczkomatu pokazuje adres,
telefon i instrukcje punktu. Niepotwierdzony cel zwrotu, brak punktu i niepełny adres mają ostrzeżenie;
bez potwierdzonego celu nie ma przycisku nawigacji. Karta palety pokazuje jej numer, status, plombę,
liczbę paczek i blokadę załadunku. **Sprawdź zawartość palety** przenosi jej numer do kontroli palety,
zachowując skany wcześniejszej kontroli do potwierdzenia zmiany.

## Wskazówki do adresów i karta wizyty

Na karcie dostawy oraz przy paczce rozwiniętego przystanku można otworzyć **Wskazówki do tego adresu**.
Wskazówki dojazdu i wejścia mają limit 1000 znaków, są zapisywane przyciskiem **Zapisz wskazówki**
i pozostają na terminalu po ponownym uruchomieniu. Są prywatne dla operatora i serwera; nowa dostawa
pod ten sam adres może z nich skorzystać. Ulica z numerem lokalu, miejscowość, kod pocztowy i kraj
tworzą tożsamość adresu — nie są łączone różne lokale, kraje ani niepełne cele dostaw.

**Więcej → Wskazówki do adresów** otwiera listę offline z wyszukiwaniem po adresie i treści. Wyszukiwanie
nie wymaga polskich znaków. Błąd odczytu lub nieczytelny zapis blokuje nadpisanie, a nie usuwa danych.
Zapis ponownie sprawdza wersję w pamięci urządzenia; jeśli inny widok ją zmienił, zachowuje wpisany tekst
i wymaga ponownego odczytu. Niezapisane zmiany mają oznaczenie oraz potwierdzenie przy opuszczaniu karty.
Usuwanie dotyczy tylko wskazówek do konkretnego adresu i wymaga potwierdzenia.

Na karcie dostawy sekcja **Kontakt i karta wizyty** pozwala ręcznie przygotować plik lub otworzyć
systemowe udostępnianie. Karta zawiera ustalony cel dostawy, odbiorcę albo punkt, telefon, instrukcje,
referencję i ewentualne ostrzeżenie. Nie zawiera prywatnych wskazówek adresowych ani podpisu i nie
potwierdza doręczenia. Nie wysyła się automatycznie do odbiorcy.

W sekcji **Inny wynik doręczenia → Gotowe opisy próby** można uzupełnić opis gotową frazą i dopisać
własny tekst. Identyczna linia nie jest dodawana ponownie, a limit opisu pozostaje równy 500 znakom.
Wybranie frazy nie zmienia statusu ani nie rejestruje próby — operator wybiera status i zapisuje próbę osobno.

## Kontrola załadunku

Kontrola załadunku i palety pozwala przygotować raport tekstowy z brakami i niezgodnościami. Telefon
otwiera systemowy wybór sposobu udostępnienia, przeglądarka pobiera plik `.txt`. Raport zawiera numery
i wynik porównania, bez pól odbiorcy i adresu; nie jest zgodą na wyjazd ani załadunek. Kopia offline
i brak aktualnego potwierdzenia są jawnie oznaczone.

Kafelek **Kontrola załadunku** na ekranie startowym porównuje skanowane numery paczek z wszystkimi
otwartymi dostawami przypisanymi do zalogowanego kuriera (bez palet). Lista jest pobierana ze wszystkich
stron API; niepełne pobranie nie zastępuje ostatniej kompletnej listy. Skanowanie działa aparatem,
skanerem sprzętowym w trybie klawiatury i przez wpisanie numeru.

Ekran pokazuje licznik zeskanowanych paczek, listę braków i paczki spoza listy. Dla tych ostatnich
sprawdza bieżącą dostawę na serwerze, rozróżniając innego kuriera, brak przypisania, zakończoną dostawę
oraz nieznany numer lub błąd weryfikacji. Duplikaty nie zwiększają liczników. Przy paczce spoza listy
można użyć **Ponów sprawdzenie**; ponowne zeskanowanie kodu po błędzie połączenia również ponawia
weryfikację i zastępuje poprzedni wynik.

**Sprawdź przed wyjazdem** pobiera nową listę dostaw i dodatkowo sprawdza na serwerze przypisanie
każdej zeskanowanej paczki, także wcześniej zgodnej z listą. Dla oczekiwanych paczek sprawdzana jest
konkretna dostawa z listy, również gdy jest to dostawa zwrotna. Zielony wynik z godziną potwierdzenia
pojawia się wyłącznie, gdy wszystkie paczki są nadal przypisane do kuriera, nie ma braków ani
nierozwiązanych wyjątków. Zmiana skanów, odświeżenie listy, opuszczenie ekranu lub przejście aplikacji
w tło unieważnia ten wynik. Potwierdzenie nie jest zapisywane jako zgoda na wyjazd w backendzie.

Skany są zapisywane lokalnie na dany dzień, serwer i użytkownika; po ponownym otwarciu ekranu oraz po
**Odśwież dostawy** są porównywane z nową listą przypisań. **Rozpocznij od nowa** czyści skany po
potwierdzeniu. Kontrola nie zmienia statusów ani przypisania dostaw.

Po udanym pobraniu zapisywana jest również pełna lista dostaw z godziną aktualizacji. Jeśli serwer jest
niedostępny (brak sieci, timeout lub HTTP 502–504), terminal może użyć zapisanej listy z bieżącego dnia,
również po ponownym uruchomieniu aplikacji. Ekran wyraźnie oznacza pracę na zapisanej kopii. Można
dalej skanować i sprawdzać braki; paczki spoza zapisanej listy wymagają weryfikacji online. Nie są
automatycznie uznawane za paczki innego kuriera. Zapisana lista nie daje zielonego potwierdzenia wyjazdu.

Po odzyskaniu połączenia **Odśwież dostawy** porównuje zachowane skany z aktualną listą.
**Sprawdź przed wyjazdem** ponownie sprawdza także przypisanie każdej paczki. Błędy sesji,
uprawnień i brak danych (HTTP 401, 403, 404) blokują kontrolę i usuwają zapisaną kopię listy, zachowując
same skany. Bez zapisanej listy na bieżący dzień pierwsze pobranie wymaga połączenia z serwerem.

## Moja trasa

Trasa ma szybkie filtry **Po terminie** i **Do 60 minut**. Sekcja **Filtry i plan trasy** udostępnia
też **Termin dziś**, **Wymaga uwagi**, **Bez terminu**, **Termin do sprawdzenia** oraz **Punkty i paczkomaty**.
Liczniki obejmują przystanki pełnej trasy. Filtr wybiera cały przystanek, jeśli pasuje do niego choć jedna
paczka — pozostałe paczki tego adresu pozostają widoczne. Wyszukiwanie działa razem z filtrem;
skan paczki przywraca filtr całej trasy, a tryb zmiany kolejności pokazuje pełną listę.

Na przystanku widać najwcześniejszy czytelny plan oraz liczbę paczek po terminie i do obsługi w ciągu
60 minut. Okno 60 minut zawiera bieżący moment i swoją końcową granicę; nie zawiera zaległych dostaw.
Terminy bez strefy czasu z API `LocalDateTime` są porównywane według czasu telefonu. Widok przelicza
je co minutę podczas aktywnej pracy oraz po powrocie do aplikacji. Nie zwiększa to liczby odczytów API.
Nieczytelny lub niemożliwy termin nie staje się terminem dzisiejszym ani zaległym; jest oznaczony do sprawdzenia.

**Propozycja kolejności według terminów** używa najwcześniejszego poprawnego planu na każdym przystanku.
Przystanki bez żadnego czytelnego terminu są na końcu; identyczne terminy zachowują dotychczasową kolejność.
Propozycję można przeglądać i zastosować przyciskiem **Ustaw pełną trasę według terminów**. Nie oblicza
czasu przejazdu i nie zmienia statusów dostaw. Błąd lokalnego zapisu pozostawia bieżącą kolejność w widoku
oraz pozwala ponowić zapis.

Raport planu obejmuje całe przystanki zgodne z wyszukiwaniem i filtrem, ich adresy, paczki i terminy.
Podaje zakres wyboru, datę źródła, tryb offline i strefę telefonu. Nie zawiera prywatnych wskazówek do adresów.
Dla zapisanej trasy opisuje zapamiętaną listę, a nie aktualne potwierdzenie statusów w managerze.

Zakładka **Trasa** pokazuje wszystkie otwarte dostawy paczek przypisane
do kuriera, pobierane ze wszystkich stron API. Początkowa kolejność wynika z planowanej daty dostawy,
a następnie daty utworzenia. Dostawy pod ten sam pełny adres są grupowane w przystanki; wielkość liter
i nadmiarowe spacje nie rozdzielają grup. Różne lokale, miasta, kody pocztowe i kraje pozostają osobno.

Strzałki przy przystanku zmieniają kolejność, zapisywaną lokalnie na dany dzień, serwer i użytkownika.
Odświeżenie zachowuje kolejność nadal istniejących przystanków, usuwa zakończone lub anulowane dostawy
i dopisuje nowe przystanki. **Przywróć kolejność według planu** usuwa lokalne ustawienie kolejności.
Ekran odświeża dostawy również po powrocie z ich kart. Nie zmienia statusów ani kolejności w backendzie.

**Nawiguj do następnego** otwiera dojazd do pierwszego przystanku na liście, a każda pozycja ma własną
nawigację, telefon i przejście do karty dostawy. Dla punktów odbioru i paczkomatów używany jest adres
i ewentualne współrzędne docelowego punktu, a nie adres domowy odbiorcy. Widoczne są też instrukcje
dostawy i dostępu do punktu.

Niepełne adresy, błędy pobrania celu, nieaktywne punkty i starsze dostawy typu `RETURN` bez jednoznacznego
adresu zwrotu są oznaczone do sprawdzenia. Niepewne cele nie otrzymują nawigacji. Dostawy palet pozostają
w **Moich dostawach**. Nie ma automatycznej optymalizacji tras ani lokalnego oznaczania paczek jako doręczonych.

Po udanym pobraniu trasa, adresy, telefony i instrukcje są zapisywane na urządzeniu osobno dla serwera
i operatora. Przy braku sieci lub HTTP 502–504 można otworzyć kopię z bieżącego dnia, również po restarcie
aplikacji. Ekran pokazuje czas aktualizacji i oznaczenie offline. Kolejność można dalej zmieniać.
Nawigację obsługuje zewnętrzna aplikacja map; dostępność map offline zależy od jej ustawień.
Błędy HTTP 401, 403 i 404 blokują użycie kopii. Pierwsze pobranie i odświeżenie wymagają połączenia.

## Podsumowanie dnia

Ekran **Podsumowanie dnia** pokazuje otwarte dostawy kuriera (także palety i zwroty), przyszłe terminy,
niewysłane skany ze wszystkich dni, kolejkę oraz stan trasy GPS. Statystyki dzienne obejmują jedynie
ostatnie 50 operacji zapisanych na tym terminalu, również innych operatorów urządzenia wspólnego.
Nie są pełnym raportem pracy kuriera.

**Zakończ pracę i wyloguj** ponownie pobiera otwarte dostawy. Otwarte dostawy na dziś lub bez terminu
wymagają potwierdzenia; nie są automatycznie zamykane. Niewysłane skany, odrzucone wysyłki oraz trwające
ponowienia blokują zakończenie. Przejścia prowadzą do odpowiedniego skanera i historii.

Po wyjaśnieniu kolejki terminal wysyła wszystkie oczekujące pozycje GPS (także powyżej 200), kończy trasę
i czeka na potwierdzenie zamknięcia sesji operatora oraz wylogowania. Błąd zatrzymuje procedurę;
niewysłane dane pozostają na urządzeniu. Funkcja korzysta z istniejących sesji urządzenia i GPS,
nie tworzy ewidencji czasu pracy ani rozliczenia zmiany.

## Kontrola palety

Kafelek **Kontrola palety** odczytuje numer palety aparatem lub skanerem i pobiera jej pełną zawartość
z `GET /pallets/tracking/{trackingNumber}`. Numery paczek są odczytywane po identyfikatorach ze wszystkich
pozycji. Błąd odczytu choć jednej paczki blokuje porównanie; lista nie jest po cichu skracana.

Skanowanie paczek pokazuje zgodne numery, braki i paczki spoza listy. Duplikaty nie zwiększają liczników.
Skany można usuwać; są zachowywane na dany dzień, serwer i operatora. Zmiana palety wymaga potwierdzenia
i rozpoczyna nową kontrolę po udanym pobraniu nowej listy. Kontrola wymaga połączenia do pobrania listy,
a same skany można porównywać bez dalszych żądań.

**Odśwież listę i sprawdź** ponownie pobiera zawartość. Pozytywny wynik pojawia się tylko przy kompletnej,
niepustej liście, bez braków i nadmiarowych paczek. Edycja skanów, odświeżenie, opuszczenie ekranu lub
przejście aplikacji w tło unieważnia potwierdzenie. Status palety, plomba i blokada załadunku są widoczne
oddzielnie. Zgodność zawartości nie stanowi zgody na załadunek i nie zmienia danych w managerze.

## Problemy z przesyłką

Przycisk **Problemy z przesyłką** w **Sprawdź przesyłkę** i na karcie dostawy otwiera zgłoszenia
powiązane z daną paczką. Kurier może zgłosić uszkodzenie, brak paczki, błędny adres, problem z etykietą,
wagą lub dokumentami oraz inny problem. Wybiera priorytet i dodaje opis (maksymalnie 2000 znaków;
obowiązkowy dla „Inny problem”). Zgłoszenie trafia do istniejącego rejestru incydentów managera.

Ekran pobiera wszystkie strony historii, pokazuje status, osobę obsługującą i przebieg sprawy.
Gdy przesyłka ma już otwarte zgłoszenie, można uzupełnić je komentarzem lub zdjęciem zamiast tworzyć
drugie. Konflikt HTTP 409 odświeża historię i zachowuje formularz.

Opcjonalne zdjęcie wykonuje się aparatem, z podglądem przed wysłaniem. Akceptowany jest JPEG do 5 MB.
Zdjęcie trafia do załączników przesyłki z numerem incydentu w nazwie pliku. Backend udostępnia
`POST /shipments/{shipmentId}/photos` dla uprawnień tworzenia administratora, managera i kuriera;
endpoint sprawdza rozmiar, MIME i nagłówek JPEG. Uprawnienia ogólnych endpointów dokumentów pozostają
bez zmian. Wysyłanie zdjęć wymaga wdrożenia tej wersji backendu.

Najpierw zapisywane jest zgłoszenie, następnie zdjęcie. Po błędzie zdjęcia formularz pamięta numer
zgłoszenia: **Ponów wysłanie zdjęcia** nie tworzy drugiego incydentu. W uzupełnieniu istniejącej sprawy
zapisany już komentarz jest usuwany z pola przed wysłaniem zdjęcia, aby ponowienie nie powielało komentarza.
Wyjście z niezapisanymi danymi wymaga potwierdzenia; podczas wysyłania ekran czeka na wynik.
Zgłoszenia i zdjęcia wymagają połączenia z serwerem — nie trafiają do kolejki skanów offline.

## Moje ustawienia

Ekran `Ustawienia` (kafelek na ekranie startowym) pozwala kurierowi samodzielnie zmieniać konfigurację
(`GET/PUT /suppliers/me/configuration`, `POST /suppliers/me/configuration/reset`, historia w `/history`).
Ustawienia wymuszone przez politykę firmy są widoczne, ale zablokowane. Zapis wysyła `version` —
przy konflikcie (409) aplikacja prosi o ponowne wczytanie danych. Konfiguracja jest buforowana lokalnie;
gdy wymagane jest skanowanie przy odbiorze lub zwrocie, ręczne dodawanie kodów przyciskiem jest wyłączone.

## Uruchomienie

```bash
npm install
npx expo start
```

Adres serwera trafia do aplikacji z kodu QR aktywacji. Przy ręcznej aktywacji podaj go razem z context path,
np. `http://192.168.1.10:8080/v1/api` (telefon i serwer w tej samej sieci; `localhost` nie zadziała z telefonu).

Aplikacja używa natywnych modułów (aparat, secure store), więc najlepiej uruchamiać ją
w development buildzie: `npx expo run:android` / `npx expo run:ios` albo `npx eas-cli@latest build --profile development`.

## Sprawdzanie

Testy wymagają Node.js 24 (korzystają z wbudowanej obsługi TypeScript i hooków modułów).

```bash
npm run typecheck
npx eslint src
npm test
```

## Historia dostawy, palety i notatki

Na karcie dostawy **Historia zmian i powiązane dostawy** pokazuje chronologiczną historię zmian
z porównaniem poprzedniej i nowej wartości. Oddzielnie prezentuje dostawy źródłowe, pochodne,
zastępujące i kontynuujące, z przejściem do ich kart. Błąd jednego odczytu nie ukrywa drugiej sekcji.
Dane pochodzą z istniejących endpointów `GET /deliveries/{id}/history` i `/related`.

**Sprawdź paletę** przyjmuje numer z aparatu lub skanera, pokazuje stan, plombę, masę i jej limit,
przewoźnika oraz historię. Zawartość można filtrować po numerze lub ID. Paczki z błędem odczytu
pozostają widoczne pod identyfikatorem. Przyciski załadunku i rozładunku przygotowują kod w skanerze;
operator zatwierdza wysyłkę osobno. Zablokowany załadunek nie ma aktywnego przycisku załadunku.

**Dostawy wymagające uwagi** otwierają odpowiedni filtr listy dostaw. Uwzględnia on nieudane próby,
osiągnięty limit, zagubienie, odmowę, niedostępność odbiorcy, przekroczony termin i niepewny cel.
Priorytet uwzględnia rodzaj problemu; lista może być dalej zawężana wyszukiwaniem i udostępniona
jako raport widocznych pozycji. Podczas odczytywania adresów wynik jest jeszcze uzupełniany.

Status próby, opis i komentarz do kroku zapisują się roboczo na urządzeniu osobno dla serwera,
operatora i dostawy. Restart i błąd sieci nie wysyłają ich automatycznie. Komentarz pozostaje przypisany
do konkretnego kroku, nawet gdy pojawi się nowa próba. Jeśli jego krok zniknął, aplikacja wymaga
jawnego przypisania notatki do nowego kroku. Po udanym zapisie w managerze odpowiednia część notatki
jest czyszczona. Błąd zapisu lokalnego ma ostrzeżenie i ponowienie; wyjście w takim stanie wymaga decyzji.

## Wyszukiwanie lokalnych operacji

Historia wyszukuje kod, identyfikator procesu i komunikaty w ostatnich 50 wynikach oraz pełnej kolejce
terminala. Filtry obejmują tryb i okres (dziś, 7 dni, cały zapisany okres). Można rozwinąć wszystkie wyniki,
także udane, przejść do procesu w managerze, paczki lub palety. Wyszukiwanie nie przegląda podpisów,
tokenów zwrotu ani danych odbiorcy z zapisanych opcji wysyłki.

Akcje kolejki zawsze dotyczą całej wysyłki. Przywrócenie do skanera zachowuje oryginalne opcje,
w tym powód odmowy i podpis. Wymaga pustych list skanów i potwierdzenia zastąpienia bieżących pól opcji.
Nie można przywracać ani usuwać wpisów podczas ponawiania wysyłki.

## Punkty najbliżej operatora

Lista punktów pobiera wszystkie strony API. **Najbliżej mnie** jednorazowo odczytuje pozycję telefonu
po uzyskaniu uprawnienia i sortuje wyniki według odległości w linii prostej. Pozycja pozostaje w pamięci
ekranu, z godziną i dokładnością odczytu; nie uruchamia śledzenia ani nie trafia do zapytania wyszukiwania.
Po 30 sekundach bez pozycji pojawia się błąd, a oczekiwanie można anulować. Wyszukiwanie po adresie
pozostaje dostępne bez lokalizacji. Punkty bez poprawnych współrzędnych są pomijane w sortowaniu
z widocznym licznikiem; wyłączenie sortowania przywraca je na listę.

**Teraz otwarte** obejmuje wyłącznie punkty z potwierdzonym przez API `isOpenNow=true`.
Brak danych o godzinach nie oznacza otwarcia. Dane punktów mają czas pobrania i odświeżają się
po powrocie na ekran. Dostęp do lokalizacji korzysta z [API Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/location/).
Zmiana systemowego opisu uprawnienia wymaga nowego natywnego builda aplikacji.

## Duplikaty w kolejce i diagnostyka

Ponowny skan kodu, który czeka już w kolejce tego samego trybu, nie tworzy kolejnej wysyłki.
Skaner pokazuje ostrzeżenie; szybkie akcje z paczki, dostawy i palety prowadzą do odpowiedniej kolejki.
Kod w innym trybie pozostaje dozwolony. Porównanie zachowuje wielkość liter identyfikatora.

W **Urządzenie → Diagnostyka i raport dla wsparcia** można sprawdzić sesję API, zapis i odczyt pamięci
lokalnej oraz istniejące uprawnienie lokalizacji. Diagnostyka nie wysyła skanów i nie uruchamia GPS.
Raport dla wsparcia zawiera wersję, model, identyfikator urządzenia, liczniki i wyniki kontroli.
Pomija dane uwierzytelniające, podpisy, tokeny zwrotu oraz listę paczek. Z adresu serwera usuwa
osadzone dane logowania, parametry zapytania i fragment URL.

## Kontrola partii paczek

**Kontrola statusów paczek** przyjmuje kolejne numery z aparatu i skanera sprzętowego. Odczyt odbywa się
w partiach po maksymalnie trzy żądania. Wynik zawiera status paczki, czas odczytu i ostatnie zarejestrowane
zdarzenie z oddziałem. HTTP 404 oznacza brak paczki; błędy sieci i uprawnień pozostają błędami odczytu.
Po utracie sieci lub uprawnień dalsze żądania są zatrzymywane, a pozostałe numery zachowane do ponowienia.
Duplikaty nie powiększają listy. Dostępne są filtry statusów, ponowienie błędów i raport tekstowy.

Na urządzeniu zapisuje się tylko listę kodów na dany dzień, serwer i operatora. Po ponownym otwarciu
statusy są pobierane ponownie. Kontrola nie zmienia statusów, nie wysyła procesów magazynowych
ani nie potwierdza fizycznej lokalizacji paczki na podstawie jej ostatniego zdarzenia.

## Dostawy do punktu i ulubione

Karta punktu ma **Moje dostawy do tego punktu**, z wyszukiwaniem, zakładkami i filtrami listy dostaw.
Zakres obejmuje docelowy punkt doręczenia lub paczkomat, a nie punkt nadania. Karta dostawy prowadzi
również do godzin i danych punktu docelowego. Godziny pokazują strefę czasu punktu i wyróżniają jego
bieżący dzień; przy nieobsługiwanej strefie aplikacja nie zgaduje wyróżnienia.

Gwiazdka na liście punktów dodaje i usuwa ulubione. Filtr **Ulubione** działa razem z wyszukiwaniem,
otwarciem i odległością. Zapis obejmuje wyłącznie identyfikatory, osobno dla serwera i operatora.
Aktualne adresy i dostępność nadal pochodzą z API. Błąd zapisu ma ostrzeżenie i przycisk ponowienia.

## Przegląd roboczych notatek i szybkie zgłoszenia

**Robocze notatki** zbierają zapisane opisy prób i komentarze bieżącego operatora na tym serwerze,
również do dostaw, które przestały być otwarte. Lista działa bez sieci, ma wyszukiwanie i przejście
do odpowiedniej dostawy. Nowe notatki pokazują datę ostatniej zmiany; starsze zapisy pozostają dostępne
bez daty. Nieczytelne dane są liczone i oznaczane ostrzeżeniem, zamiast znikać jako „puste”.
Podsumowanie dnia pokazuje liczbę notatek. Wylogowanie ich nie usuwa i nie wysyła automatycznie.

**Zgłoś brak paczki** na liście braków załadunku lub palety otwiera formularz problemu z kategorią
„Brak paczki”. Zapis nadal wymaga działania operatora; istniejące otwarte zgłoszenie można uzupełnić.
Kontrola partii paczek ma również przejście do zgłoszenia problemu z odczytaną paczką.

Na trasie **Ustaw jako następny przystanek** przenosi wybrany przystanek na początek, a **Przenieś ten
przystanek na koniec** odkłada aktualny cel na później. Cała grupa dostaw pod wspólny adres pozostaje
razem. Zmiana zapisuje lokalną kolejność, bez rejestrowania próby lub zmiany statusu dostawy.

Kontrola partii przyjmuje też listę do 500 różnych numerów, po jednym w wierszu. Przed dodaniem wykrywa
numery już obecne i duplikaty we wklejonej treści. Zbyt długa lista jest odrzucana w całości, bez cichego
obcinania. Podsumowanie dnia ma osobny raport tekstowy z licznikami i oznaczeniem niezweryfikowanych
odczytów; nie stanowi pełnego rozliczenia kuriera.

## Podpisy, skróty i referencje

Karta dostawy pokazuje metodę i podgląd rysowanego podpisu zapisanego w terminalu. Podgląd odczytuje
wyłącznie obsługiwane numeryczne linie podpisu; inne dokumenty lub formaty mają informację o braku
podglądu. Nie wykonuje dowolnego SVG, skryptów ani zewnętrznych odwołań. Podpis nie jest dodawany
do raportów dla wsparcia ani raportów operacyjnych.

Sekcja **Dostosuj szybkie skróty** w zakładce **Więcej** pozwala wybrać do czterech narzędzi na ekran **Dzisiaj**. Wybór zapisuje się
na urządzeniu osobno dla serwera i operatora. Pozostałe narzędzia nadal są dostępne w odpowiednich zakładkach.
Wybór spoza dozwolonej listy nie tworzy dowolnego adresu nawigacji.

Lista dostaw wyszukuje też **referencję klienta**. Referencja jest widoczna na karcie dostawy i przy
paczce w trasie, również w zapisanej kopii offline. Nie zmienia grupowania przystanków.

Na karcie punktu **Dzisiaj** uwzględnia lokalną datę punktu i wyjątki kalendarzowe, również dla punktów
standardowo całodobowych. Harmonogram tygodniowy pozostaje widoczny osobno. Brak obsługi strefy
czasu nie prowadzi do zgadywania dzisiejszych godzin.

## Raporty list i procesów

Lista dostaw pozwala udostępnić raport aktualnie widocznych pozycji. Uwzględnia zakładkę, wyszukiwanie,
filtr i zakres wybranego punktu. Raport podaje liczbę wybranych pozycji względem zakresu listy,
numery i planowane terminy, bez pól odbiorcy i adresu. Podczas uzupełniania danych lub po błędzie
odświeżenia przygotowanie raportu jest zablokowane.

Karta procesu ma wyszukiwanie oryginalnego i nowego numeru paczki oraz komunikatu. Filtry rozdzielają
udane, błędne i niepotwierdzone wyniki. Raport zawiera wybrane pozycje bez surowego SOAP, podpisów,
danych odbiorcy z żądania i tokenów zwrotu. Proces paletowy prowadzi do podglądu palety. Wynik w toku
odświeża się co 10 sekund, gdy ekran jest widoczny i aplikacja aktywna; żądania nie nakładają się.

Formularz problemu ma szablony opisów zależne od kategorii. Wybrany opis dopisuje się do istniejącej
treści, nie zastępuje jej i nie jest automatycznie wysyłany. Ponowne wybranie tej samej linii nie powiela
opisu; przekroczenie limitu 2000 znaków zostawia poprzednią treść.

## Punkty odbioru bez sieci

Po pełnym odczycie listy terminal zapisuje kopię adresów, kontaktów i instrukcji z bieżącego dnia,
osobno dla operatora i serwera. Przy braku sieci, timeoutach lub HTTP 502–504 można z niej korzystać
na liście i kartach punktów. Kopia listy musi odpowiadać zapisanej frazie wyszukiwania i filtrowi odbioru.
Przechowywana jest jedna ostatnia lista dla tego operatora i serwera.

Ekran oznacza godzinę kopii. W trybie offline nie pokazuje „otwarte teraz”, nie stosuje filtra otwarcia
i nie potwierdza warunków obsługi. Nie zapisuje harmonogramu jako aktualnego stanu punktu. Telefon,
adres i nawigacja pozostają dostępne; mapy bez sieci zależą od aplikacji map. Błędy sesji, uprawnień
oraz brak punktu nie korzystają z kopii i usuwają ją z bieżącego widoku.

Pole podpisu skanera korzysta z zapisanej wartości opcji wysyłki. Po restarcie, zmianie trybu lub
przywróceniu kolejki pokazuje zachowany podpis; nie przedstawia go jako pustego pola. Dla innego
formatu potwierdzenia informuje o zapisanym podpisie bez podglądu. Wyczyszczenie pola usuwa także
wartość używaną do wysyłki.

Historia operacji paletowych przechowuje numer palety osobno od kodów paczek z wyniku. Przejście
**Sprawdź paletę** korzysta z tego pola, a przyciski przy poszczególnych wynikach otwierają paczki.
Starsze wpisy bez osobnego numeru palety pozostają dostępne przez podgląd procesu.

W kontroli partii **Wstrzymaj odczyt i zbieraj kody** pozwala przygotować listę bez kolejnych żądań
statusów. Bieżące żądania kończą się, a następne czekają. Wstrzymanie jest zapisywane razem z numerami;
po restarcie odczyt nie rozpocznie się sam. **Wznów odczyt statusów** obejmuje nieodczytane pozycje
i błędy, a osobne ponowienie może sprawdzić także numery wcześniej nieznalezione. Przerwa nie usuwa
wyników ani kodów i nie zmienia statusów w managerze.

Nowe numery po zwrocie lub odmowie są zapisywane w lokalnej historii w osobnym polu i mają przejście
**Nowa paczka**. Wyszukiwanie obejmuje numer pierwotny i nowy. Powtórzenie numeru pierwotnego
przez odpowiedź managera nie jest przedstawiane jako utworzenie nowej przesyłki.

Duże listy pokazują postęp odczytu dostaw i punktów. Po opuszczeniu listy kolejne strony nie są
pobierane dla nieaktualnego widoku; trasa nie rozpoczyna kolejnych odczytów paczek ani punktów.
Żądanie już wysłane może dokończyć się, ale jego wynik nie zastępuje danych nowszego widoku.
Niepełny odczyt nie jest uznawany za kompletną listę.

Na trasie można wyszukać paczkę, referencję, odbiorcę lub adres, również skanem
z aparatu i na zapisanej trasie offline. Wyniki pokazują całe przystanki z numerami
z pełnej trasy; przesuwanie strzałkami i ustawienie następnego przystanku zawsze
operuje na całej trasie. Z karty paczki i otwartej dostawy można przejść wprost do
wyszukania jej przystanku. Samo wyszukiwanie nie potwierdza przypisania online.

Kontrola załadunku zachowuje kod już przy rozpoczęciu sprawdzania, aby po
przerwaniu odczytu można było sprawdzić go ponownie. Błąd zapisu skanów lub kopii
listy offline jest widoczny i ma akcję ponowienia. Nieczytelne dane albo błąd
odczytu pamięci blokują nową kontrolę; zapis nie jest zastępowany pustą listą.
Można ponowić odczyt lub świadomie rozpocząć kontrolę od nowa po potwierdzeniu.

„Moje auto” zbiera uwagi o braku lub nieaktywności pojazdu i przewoźnika, prawie
jazdy oraz zapisanym certyfikacie ADR. Brak ADR nie jest sam w sobie problemem.
Daty bez godziny porównywane są jako dni kalendarzowe, a nieprawidłowa data nie
jest pokazywana jako ważna. Raport udostępniany ręcznie zawiera przypisanie i uwagi,
bez numerów dokumentów i danych osobowych kierowcy. Widok odświeża dane po powrocie;
błędy odświeżania nie blokują zatrzymania aktywnego GPS.

Listy kontroli załadunku mają wyszukiwanie po kodzie, odbiorcy, adresie i komunikacie
oraz filtry braków, pozycji spoza manifestu i zgodnych skanów. Każda sekcja pokazuje
początkowo 30 pozycji i pozwala doładować kolejne. Liczniki i sprawdzenie przed
wyjazdem zawsze obejmują cały manifest; raport również pomija filtry widoku.
Z list można przejść do danych paczki lub przypisanej dostawy.

„Moje procesy” pozwalają szukać po numerze paczki, nowym numerze zwrotu, numerze
palety, identyfikatorze operacji i komunikacie oraz filtrować tryb i wynik. Aparat
wprowadza numer do wyszukiwania; karta paczki ma bezpośredni skrót. Zakres
wyszukiwania i ręcznie udostępniany raport obejmują tylko odczytane strony;
starsze procesy pobiera się przyciskiem. Powrót z karty operacji zachowuje listę,
a odświeżenie zaczyna od najnowszej strony. Równoległe i nieaktualne odpowiedzi
nie zastępują wyniku nowego żądania; powtarzające się strony wymagają odświeżenia.

W historii można wstrzymać automatyczne ponawianie całej kolejki tego terminala.
Pauza nie anuluje trwającej próby i nie blokuje ręcznego „Ponów” ani wysyłania
nowych skanów. Stan jest zapisywany na urządzeniu; błąd odczytu ustawienia
wstrzymuje automat, a błąd zapisu jest widoczny i pozwala go ponowić. Stan pauzy
widać też na ekranie głównym, w skanerze, podsumowaniu dnia i diagnostyce.

Każda wysyłka w kolejce ma rozwijany podgląd jej oryginalnych opcji: kod dostawcy,
powód odmowy, obecność tokenu lub odbiorcę i podpis, zależnie od trybu. Token
pozostaje ukryty. Raport kolejki obejmuje całe wysyłki wybrane filtrami, pokazuje
ich liczbę względem całej kolejki, a pomija dane odbiorców, podpisy, tokeny i treść
błędów. Udostępnienie raportu nie wysyła operacji do managera.

Z przystanku trasy można otworzyć godziny i dane docelowego punktu odbioru.
Powtarzający się punkt ma jeden przycisk na przystanku. Skrót działa też z zapisu
trasy offline; karta punktu nadal oddziela dane zapisane od aktualnych godzin.
Punkt nadania i niepotwierdzony cel zwrotu nie są uznawane za punkt docelowy.

„Sprawdź przesyłkę” przechowuje osobno dla operatora i serwera 20 ostatnio
sprawdzonych numerów. Wybór numeru ponawia odczyt z API. Lista nie zapisuje statusów,
adresów ani danych odbiorcy; można ją wyczyścić po potwierdzeniu, niezależnie od
skanów i kolejki. Błędy odczytu blokują nadpisanie listy, a błędy zapisu mają akcję
ponowienia. Odpowiedź starego wyszukiwania nie zastępuje nowego wyniku.

Historia zdarzeń paczki pokazuje liczbę widocznych pozycji względem pełnej listy
z odpowiedzi API. Początkowe 15 zdarzeń można rozszerzać kolejnymi partiami;
wyszukanie innej paczki resetuje ten widok. Błąd otwarcia telefonu lub map na karcie
odbiorcy jest pokazywany na tej karcie.

Historia zgłoszeń paczki ma wyszukiwanie po numerze sprawy, opisie i komentarzach,
filtry stanu, rodzaju problemu i krytycznego priorytetu. Pokazuje najnowsze sprawy
pierwsze, początkowo do 10 wyników, z rozwijaniem kolejnych. Raport obejmuje zapisane
opisy i komentarze wszystkich wyników filtrów; pomija niewysłany formularz i zdjęcia.
Zmiana filtrów nie wybiera innego zgłoszenia do uzupełnienia. Pobieranie pokazuje
postęp, usuwa duplikaty stron i zatrzymuje formularz przy niepełnej historii lub
zgłoszeniu przypisanym do innej przesyłki.

W kontroli statusów partii można szukać numeru, oddziału i komunikatu oraz łączyć
wyszukiwanie z filtrem statusu i oddziałem ostatniego odczytanego zdarzenia.
Brak informacji o oddziale jest osobnym filtrem. Raport obejmuje pozycje pasujące
do filtrów i podaje ich liczbę względem całej kontroli. Odczyt ostatniego oddziału
nie potwierdza fizycznej lokalizacji paczki.

Kontrola palety zapisuje ostatnią kompletną listę na bieżący dzień, osobno dla
operatora i serwera. Przy błędach sieci oraz HTTP 502–504 można kontynuować skanowanie
tej samej palety offline. Lista innej palety, niepełna, przyszła lub ze starszego
dnia nie jest przywracana. HTTP 401/403/404 usuwa kopię zamiast uruchamiać tryb
offline. Wynik i raport wskazują źródło danych; potwierdzenie zgodności wymaga
odświeżenia online. Kopia zawiera tylko dane potrzebne do kontroli, bez kontaktów
przewoźnika. Błąd zapisu kopii jest widoczny i ma akcję ponowienia.

Nieczytelny zapis skanów lub błąd pamięci blokuje nadpisywanie kontroli partii
oraz palety. Można ponowić odczyt albo po potwierdzeniu rozpocząć pustą kontrolę.
W kontroli partii taka nowa lista ma wstrzymany odczyt, aby operator mógł najpierw
zebrać numery. Czyszczenie całej listy obejmuje również pozycje ukryte przez filtry.

„Moje zgłoszenia” pokazują pełną listę spraw przypisanych do zalogowanego operatora.
API jest wywoływane z `assignedToMe=true`; każda odpowiedź jest dodatkowo sprawdzana
pod względem właściciela. Domyślnie widać aktywne sprawy, najpierw krytyczne. Można
szukać paczki skanem, numeru sprawy, opisu lub komentarza, filtrować rodzaj, stan
oraz priorytet i sortować według daty zgłoszenia lub ostatniej aktywności. Raport
obejmuje wybrane sprawy, bez pobierania globalnej listy zgłoszeń. Ekran ma skrót
na stronie głównej i może być jednym z czterech skrótów operatora.

Karta przypisanej sprawy otwiera dokładnie wskazane zgłoszenie. Pozwala przejrzeć
wpisy od najnowszego i dodać komentarz do 2000 znaków. Przed zapisem ponownie
pobiera zgłoszenie, sprawdza jego ID, przypisanie i aktywny stan. Niewysłany tekst
jest zapisywany lokalnie osobno dla operatora, serwera i zgłoszenia i przywracany
po ponownym otwarciu aplikacji. Zapis w toku blokuje wyjście; po potwierdzonym
zapisie roboczym można opuścić kartę bez kasowania komentarza. Błąd lokalnego
zapisu wymaga ponowienia lub świadomego opuszczenia niezapisanej wersji.
Niepewny wynik zapisu wymaga ręcznego odświeżenia historii przed kolejną próbą;
komentarze nigdy nie są automatycznie ponawiane. Potwierdzony komentarz jest
czyszczony z formularza przed ponownym odczytem historii, więc błąd tego odczytu
nie powoduje ponownego wysłania komentarza.

Przed wysłaniem komentarza terminal musi potwierdzić na urządzeniu zapis oznaczenia
„wymaga sprawdzenia historii”. Błąd tego zapisu zatrzymuje wysyłkę. Oznaczenie jest
usuwane dopiero po potwierdzeniu serwera; jeśli nie uda się usunąć lokalnej kopii,
komentarz pozostaje uznany za zapisany w managerze, a po restarcie ponowne wysłanie
wymaga sprawdzenia historii. Otwarcie karty lub szkicu nie wysyła komentarza.

„Robocze notatki” łączą notatki dostaw i komentarze zgłoszeń. Przegląd działa offline,
ma osobne filtry rodzaju i filtr „Sprawdź historię” dla wcześniejszych prób wysyłki.
Nieczytelne własne zapisy są zliczane i zachowywane; nie uznajemy ich za puste.
W podsumowaniu dnia i jego raporcie widać liczbę komentarzy roboczych i prób
wymagających sprawdzenia historii. Z tego miejsca można przejść bezpośrednio do
takich wpisów. Usunięcie szkicu na karcie zgłoszenia wymaga potwierdzenia i dotyczy
wyłącznie zapisu na urządzeniu, bez usuwania komentarzy zapisanych w managerze.

Podsumowanie dnia ma osobny przycisk odczytu aktywnych i krytycznych spraw
przypisanych do operatora. Po pierwszym użyciu licznik jest ponownie sprawdzany
przy powrocie na ekran. Raport rozróżnia potwierdzone liczby i nieodczytany stan;
błąd zgłoszeń nie zastępuje informacji o dostawach. Sam odczyt nie zmienia
przypisania spraw i nie stanowi dodatkowej blokady wylogowania.

Listy i karty zgłoszeń pokazują zapisany sposób oraz datę rozwiązania. Ponownie
otwarta sprawa nie pokazuje starego rozwiązania, nawet gdy starszy serwer zwróci
nieaktualne pole. Ostatnia aktywność pochodzi wyłącznie z poprawnych dat odpowiedzi
serwera lub wpisów historii. Nieustalona data nie jest zastępowana bieżącą datą.
Sposób rozwiązania jest też uwzględniany w raportach zapisanych zgłoszeń.


### Rozwiązanie i ponowne otwarcie przypisanego zgłoszenia

Karta własnego zgłoszenia obsługuje komentarz, zamknięcie sprawy i ponowne otwarcie.
Przed każdą zmianą pobiera bieżącą sprawę i sprawdza dokładny identyfikator, przypisanie
do operatora i stan. Zamknięcie oraz ponowne otwarcie wymagają osobnego potwierdzenia.

Terminal udostępnia 12 sposobów rozwiązania: wyjaśnienie, poprawę danych, duplikat,
nieprawidłowe zgłoszenie, odnalezienie paczki, przekierowanie po błędnym sortowaniu,
poprawiony lub uzyskany adres, ponowną lub ręczną etykietę i otrzymane lub odtworzone
dokumenty. Są to zapisy wyniku wykonanych czynności: nie edytują danych przesyłki.
Wyjaśnienie i nieprawidłowe zgłoszenie wymagają notatki; ponowne otwarcie wymaga powodu
(do 2000 znaków). Opcje zmieniające status paczki, np. anulowanie, zwrot, utrata lub
doręczenie bez skanu, nie są dostępne w tym formularzu.

Wybrane działanie i dokładny tekst są zachowywane w istniejącym lokalnym szkicu sprawy,
z zakresem operatora, serwera i identyfikatora. Starsze szkice komentarzy działają nadal.
Także rozwiązanie z pustą opcjonalną notatką pojawia się w centrum notatek i bilansie dnia.
Przed wysyłką wymagany jest trwały zapis znacznika próby; błąd pamięci blokuje POST.
Po utracie odpowiedzi lub nieudanym usunięciu szkicu znacznik pozostaje po restarcie.
Terminal nie ponawia zmiany automatycznie. Ręczne odświeżenie i sprawdzenie historii
odblokowuje formularz; zmiana stanu sprawy nie usuwa ani nie przekształca szkicu.


### Kontrola kodów rejonu na trasie

W `Trasa → Filtry i plan trasy → Kontrola kodów rejonu` można pobrać aktualny rejon
bieżącego kuriera. Terminal używa `/suppliers/me/configuration` i
`/suppliers/by-suppliercode/{code}`, sprawdzając zgodność identyfikatora i kodu kuriera.
Nie pobiera listy innych kurierów ani nie zmienia przydziałów.

Kontrola obejmuje całą aktualnie odczytaną trasę, niezależnie od filtrów widoku.
Rozróżnia kod na liście rejonu, kod spoza listy oraz brak kodu. Zachowuje dokładną
semantykę backendowego `DeliveryArea.coversPostalCode`: porównanie tekstu, bez
rozszerzania prefiksów, zakresów, usuwania znaków i domyślania kraju. Wynik „spoza listy”
stanowi wskazówkę do sprawdzenia, a nie dowód błędnego przypisania. Każdy wynik ma
przejście do dostawy; lista pokazuje kolejne porcje po 10 pozycji.

Brak rejonu lub pustej listy jest pokazywany jako brak możliwości porównania.
Błąd odczytu nie jest traktowany jako pusty rejon. Widać osobno datę rejonu i źródło
trasy, także dla trasy offline. Rejon nie jest trwale zapisywany; powrót na ekran lub
przejście aplikacji do tła unieważnia jego odczyt i wymaga ponownego sprawdzenia.
