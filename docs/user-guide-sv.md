# Användarhandbok — Stabsstöd (svenska)

Stabsstöd är ett stödsystem för en insatsstab. Allt du skriver sparas lokalt i
bläddraren först och synkas till servern när du är uppkopplad. Det går bra att
arbeta helt offline.

## Kom igång

1. Gå till webbadressen som din administratör har delat (t.ex.
   `https://stabsstod.exempel.se/`).
2. Logga in med ditt användarnamn och ditt lösenord.
3. Om du är ny användare eller nyligen fått ett tillfälligt lösenord: du blir
   ombedd att byta lösenord direkt. Det nya lösenordet måste vara minst 12
   tecken, innehålla både bokstav och siffra, och får inte vara detsamma som
   ditt användarnamn.

## Skapa en insats

1. Klicka på **Insatser** i toppmenyn.
2. Klicka på **Skapa insats**.
3. Fyll i insatsens namn, typ och starttid. Välj vilka funktioner som ska
   finnas med från början.
4. Klicka **Skapa insats**. Du kommer till insatsens arbetsyta.

## Ljust eller mörkt läge

Reglaget med sol och måne högst upp växlar mellan ljust och mörkt läge. Valet sparas i
webbläsaren på den enhet du använder. Innan du valt följer appen enhetens inställning.
Utskrifter är alltid ljusa.

## Arbetsytans flikar

- **Läge** — lägesbild, fakta (verifierade / antaganden / informationsbehov).
- **Inriktning** — uppdrag och inriktning (skrivs av stabschef / ställföreträdare).
- **Samordning** — beslut och beslutsförslag.
- **Logg** — händelser och noteringar under insatsen. **Redigera** rättar en post; den
  tidigare texten finns kvar under **Versioner**.
- **Karta** — ritade kartobjekt (punkt, linje, polygon, cirkel).
- **Stab** — uppdelad i genomgångar, pass och överlämning, aktörer, resurser, bilagor samt
  funktioner och medlemmar.
- **Tidslinje** — allt som har en tid, på en axel.
- **Rapporter** — lägesrapport, arkivexport, avvecklingsplan, utvärdering och
  väggvisning (se "Rapporter" nedan).

## Läge — fakta

I fliken Läge kan du skapa fakta och markera dem som verifierade, antaganden
eller informationsbehov. Varje ändring skapar en ny version; gammal version
behålls. Om två personer redigerar samma fakt samtidigt visas en konflikt —
välj vilken version som ska gälla.

## Karta — rita objekt

1. Klicka på **Karta**.
2. Välj ritläge i verktygsfältet: **Punkt**, **Linje**, **Polygon** eller
   **Cirkel** (eller **Välj** för att markera befintliga).
3. Klicka på kartan för att rita.
4. Fyll i namn, lager, allvarlighetsgrad, giltighet och beskrivning.
5. Klicka **Spara objekt**.

Medan du ritar visar en ledtråd under verktygsfältet vad du ska klicka på härnäst:

- **Linje**: klicka för varje punkt, klicka sedan på sista punkten igen för att avsluta.
- **Polygon**: klicka för varje hörn, klicka sedan på första hörnet för att stänga ytan.
- **Cirkel**: klicka i mitten, flytta musen och klicka igen för radien.

För att ändra en sparad form markerar du den med **Välj**, drar i formen eller dess punkter
och trycker **Spara**. Försöker du lämna sidan med en osparad form får du frågan om du vill
kasta den. Kartan minns mittpunkt och zoom mellan besöken. Lager som du inte vill se kan du
dölja i listan nere till höger. Återkallade objekt finns kvar i historiken men ritas inte.

Sökrutan hittar orter, kommuner och län. Den känner bara till platser när administratören
har läst in platsdata (se administratörshandboken); innan dess hittar den inget.

## Logg

Skriv händelser i loggen under fliken **Logg**. Välj kategori (händelse,
information, beslut, kontakt, övrigt) och ange händelsetid. Loggposter som
återkallas visas genomstrukna.

Observera: loggen kan delas utanför stabsrummet. Skriv sakligt och undvik
känsliga uppgifter.

## Stab — medlemmar, roller och funktioner

Stabschef, biträdande stabschef och systemadministratörer bestämmer vem som deltar.
Öppna **Stab → Funktioner och medlemmar**; medlemslistan har **Lägg till** och, på varje rad, **Ändra** och
**Ta bort**.

- **Roll** styr vad du får skriva: stabschef, biträdande stabschef, funktionsledare,
  stabsmedlem, beslutsfattare eller observatör. En observatör kan bara läsa.
- **Stabsfunktioner** är rutorna du bockar i i redigeraren (till exempel Operation eller
  Logistik). Det du skriver knyts till dina funktioner: en stabsmedlem skriver i sin egen
  funktion. En observatör kan inte ingå i en funktion.
- När du skapar en insats kan du lägga till medlemmar direkt, men funktionerna skapas
  från mallen, så bocka i funktionerna efteråt med **Ändra**.

## Synkstatus — märket i rubriken

Det lilla märket i rubriken visar om ditt arbete har nått servern.

- **Synkad** — allt du skrivit finns på servern.
- **N väntar på synk** — sparat på den här enheten, på väg till servern.
- **Offline – N sparade lokalt** — ingen uppkoppling; inget försvinner, det laddas upp senare.
- **Synkfel – N väntar** — senaste försöket misslyckades; appen försöker igen.
- **N synkproblem** — servern godtog inte vissa ändringar (till exempel att du inte längre
  får redigera, eller att insatsen stängdes under tiden). Klicka på märket för att öppna
  panelen **Synkproblem**: varje avvisad ändring listas, den ligger kvar på din enhet och
  **Försök igen** skickar den en gång till. Fråga stabschefen om det fortsätter misslyckas.

På sidor utanför en insats (till exempel insatslistan) visar rubriken summan för alla
insatser på enheten: "N ej synkade" och "N synkproblem". Synken fortsätter i bakgrunden
för alla insatser, även när du tittar på en annan.

## Återkallade poster

Inget raderas. När du **Återkallar** en loggpost, uppgift, beslut, kartobjekt osv. måste
du ange en anledning. Posten ligger kvar i listan, genomstruken och märkt "Återkallad"
med anledningen. Med **Visa återkallade** ovanför listan döljer eller visar du dem. Du
kan bara återkalla dina egna poster (stabschef och biträdande har vidare rättigheter).

## Bilagor

På insatsens översiktssida (den med medlemslistan), under **Bilagor**, använder du **Ladda upp fil** eller, på mobil och surfplatta, **Ta foto** (öppnar kameran).
Filen sparas först på enheten och får status **Väntar på uppladdning**, sedan **Laddar
upp** och till sist **Uppladdad**. Är du offline väntar den och laddas upp en gång,
automatiskt, när du är uppkopplad igen — du kan stänga appen under tiden så länge du
öppnar den igen på samma enhet. Visas **Misslyckades**, tryck **Försök igen**. Största
storlek bestäms av administratören (25 MB som standard). Kollegor kan bara ladda ner
filen när den är uppladdad.

## Rapporter

**Rapporter** är samlingen för det du lämnar vidare eller skriver ut:

- **Lägesrapport** — en sammanställd rapport; använd webbläsarens utskrift för att få PDF.
- **Arkivexport** — hela insatsen som ZIP (poster, logg, beslut, uppgifter och bilagor).
  Bara stabschef och biträdande kan exportera, och du måste vara online.
- **Avvecklingsplan** — vad som ska arkiveras, kasseras eller lämnas över.
- **Utvärdering** — lärdomar. Den går att skriva även efter att insatsen stängts.
- **Väggvisning** — skrivskyddad helskärmsvisning för storbildsskärm; öppnas i ny flik.

## Avsluta och öppna en insats igen

På avvecklingsplanens sida finns styrningen **Insatsens status**. Stabschef, biträdande
stabschef och administratörer kan **Påbörja avveckling** och **Stäng insatsen**.

- En stängd insats går bara att läsa. Bara utvärderingen kan fortfarande skrivas.
- Har din enhet osynkade ändringar blockeras stängningen med **Synka först**; annars
  skulle de avvisas efteråt.
- Bara en systemadministratör kan **Öppna igen** en stängd insats (tillbaka till
  avveckling). Dubbelkolla före du stänger.
- En enhet som var offline när insatsen stängdes får veta det när den kopplar upp; det
  den skrev under tiden syns under **Synkproblem**.

## Arbete offline

- Rubriken visar "Offline" när du inte har uppkoppling.
- Du kan fortfarande skapa och redigera inlägg, fakta, kartobjekt osv. Allt
  sparas lokalt och kös för uppladdning.
- När du får uppkoppling igen synkas dina ändringar automatiskt, och ändringar
  från andra i staben hämtas hem.
- Om två personer har ändrat samma sak medan en var offline visas en konflikt
  som du kan lösa.
- Det du skriver offline ligger kvar på enheten. Laddar du om sidan offline öppnas
  arbetsytan från datan på enheten.

## Sessionen har gått ut

Om din inloggning tar slut medan du arbetar ser du **Sessionen har gått ut**. Logga in
igen i rutan: dina osynkade ändringar ligger kvar på enheten och fortsätter laddas upp.
Du tappar inte sidan du var på.

## Logga ut på en delad dator

När du trycker **Logga ut** får du frågan om du vill **Radera lokala data på den här
enheten**. Bocka i det på varje dator som inte bara är din: insatsdata, offline-filer och
cachade namn tas då bort från webbläsaren. Finns osynkade ändringar säger rutan hur många
som skulle gå förlorade; vänta helst på **Synkad** först. Utan bocken ligger datan kvar
till nästa inloggning. Misslyckas raderingen får du veta att du själv ska rensa
webbplatsdata i webbläsaren. Med flera flikar öppna loggas de andra flikarna ut också.

## Fungerar offline på min enhet?

Öppna **Konto**. Raden **Offline-stöd** säger **aktivt** eller **inte tillgängligt** och,
om inte, varför: sidan är inte HTTPS, webbläsaren är för gammal eller offline-motorn är
inte installerad än (ladda om en gång och vänta några sekunder). Kontrollera detta
*innan* du litar på offline-läget i fält.

## PWA (installera appen)

Om din enhet litar på serverns CA-certifikat kan du installera appen som en
Progressive Web App (PWA). Då finns den på hemskärmen och öppnas även utan
uppkoppling. Fråga din administratör om CA-certifikatet om offline-läget inte
fungerar.

## Språk

Välj svenska eller engelska med språkknappen i toppmenyn.
