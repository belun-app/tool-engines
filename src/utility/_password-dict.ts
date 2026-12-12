/**
 * Built-in word lists for the password strength estimator, hand-picked and small enough to
 * ship with the page. A word's position (1-based) is used as the number of guesses needed to
 * reach it, but only the first lines of the password list follow a published rank order
 * (123456, password, 123456789 …); after that every list is grouped by kind (keyboard runs,
 * digit patterns, names, Russian entries; for English words: the commonest words, then
 * colours, animals, food and other password themes), so those positions only approximate how
 * early a word is tried. Measured ranks come from the word-frequency lists the page loads at
 * run time (parseWordList: about 19 000 English and 25 000 Russian words); a word on both
 * counts at its lower rank.
 */

const words = (list: string): string[] => list.trim().split(/\s+/);

/** Passwords that top breach corpora, lowercase. Latin and Cyrillic. */
export const COMMON_PASSWORDS = words(`
  123456 password 123456789 12345678 12345 qwerty 1234567 111111 1234567890 123123
  abc123 1234 password1 iloveyou 1q2w3e4r 000000 qwerty123 zaq12wsx dragon sunshine
  princess letmein 654321 monkey 27653 1qaz2wsx 123321 qwertyuiop superman asdfghjkl
  7777777 121212 666666 football baseball welcome admin 1q2w3e 112233 qwe123 555555
  123qwe 1111 159753 trustno1 shadow master 696969 mustang michael jennifer jordan
  michelle hunter buster soccer harley batman andrew tigger charlie robert thomas hockey
  ranger daniel starwars klaster george computer jessica pepper 11111111 131313 freedom
  777777 pass maggie ginger joshua cheese amanda summer love ashley nicole chelsea biteme
  matthew access yankees 987654321 dallas austin thunder taylor matrix william corvette
  hello martin heather secret merlin diamond 1234qwer gfhjkm hammer silver 222222 88888888
  anthony justin test bailey q1w2e3r4t5 patrick internet scooter orange 11111 golfer
  cookie richard samantha bigdog guitar jackson whatever mickey chicken sparky snoopy
  maverick phoenix camaro peanut morgan welcome1 falcon password123 qweasd qweasdzxc
  ytrewq 1q2w3e4r5t q1w2e3r4 q1w2e3 qazwsx 123qweasd zxcvbnm asdfgh zxcvbn 1qazxsw2
  zaq1xsw2 zaq1zaq1 qwertyu qwerty1 qwerty12 asdasd qweqwe 123654 147258369 789456123
  147852 159357 852456 741852963 963852741 0987654321 1111111 1111111111 212121 123123123
  456789 321654 102030 101010 123654789 7654321 0000 00000000 999999 888888 333333 444444
  12341234 11223344 123456a a123456 123456q qwerty7 1234qwerty killer gfhjkm123 parol
  parol123 marina natasha nastya kristina maksim dima sasha masha vika katya lena olga
  tatiana svetlana irina anna anastasia andrey sergey alexander alex vladimir dmitry
  zvezda solnce lyubov kotik zaika samsung nokia lenovo apple google yandex mail
  passw0rd p@ssw0rd p@ssword pa55word pass123 pass1234 password12 password1234 admin123
  root toor test123 guest login changeme default secret123 qwerty12345 1qaz2wsx3edc
  iloveyou1 iloveyou2 loveyou lovely babygirl angel angel1 jesus jesus1 rockyou
  butterfly purple daniel1 friends flower 123abc abc1234 abcd1234 aaaaaa aaa111 a1b2c3
  a1b2c3d4 asdf1234 1234asdf asd123 zxc123 qaz123 123zxc 123asd q12345 1q2w3e4r5t6y
  monkey1 dragon1 shadow1 master1 football1 baseball1 superman1 princess1 sunshine1
  letmein1 trustno1 hello123 welcome123 money money1 mother father family 1q2w3e4 qwer1234
  asdfg qwert zxcvb starwars1 pokemon pokemon1 minecraft fortnite naruto liverpool
  arsenal barcelona realmadrid juventus chelsea1 manchester spartak zenit dinamo cska
  пароль йцукен привет любовь люблю солнышко наташа максим кристина марина анастасия
  котик зайка светлана настя катя саша маша алина ангел мама папа фыва фывапролдж
  йцукенгшщз ячсмить пароль123 любимая солнце россия москва qazxsw xswzaq
`);

/** Common English words: the commonest words first, then words grouped by password theme. */
export const ENGLISH_WORDS = words(`
  the of and to in is you that it he was for on are as with his they at be this have from
  or one had by word but not what all were we when your can said there use an each which
  she do how their if will up other about out many then them these so some her would make
  like him into time has look two more write go see number no way could people my than
  first water been call who oil its now find long down day did get come made may part
  love baby angel monkey dragon sun star moon sky blue red green black white pink purple
  orange yellow gold silver fire ice snow rain storm thunder wind cloud summer winter
  spring autumn flower rose lily daisy tiger lion wolf bear eagle hawk falcon horse dog cat
  puppy kitty kitten bunny rabbit mouse fish shark whale dolphin turtle snake spider
  butterfly bird chicken duck pig cow sheep goat fox deer happy lucky sweet sexy cute
  pretty hot cool crazy magic secret hello welcome friend friends family mother father
  sister brother daughter son wife husband girl boy lady man woman king queen prince
  princess knight hero master lord god jesus christ heaven hell devil demon ghost shadow
  dark light night day morning evening forever always never life death live dream hope
  faith peace power money cash rich gold diamond pearl crystal jewel heart soul mind body
  angel smile kiss hug honey sugar candy cookie chocolate cherry apple banana lemon peach
  strawberry coffee tea beer wine whiskey pizza cheese bacon burger pepper ginger
  football soccer baseball basketball hockey tennis golf rugby boxing racing runner
  hunter killer fighter soldier warrior ninja samurai pirate cowboy rider driver player
  gamer winner champion legend rocket rock music guitar piano drum song dance party
  summer beach ocean sea river lake island mountain forest garden house home city
  country world earth planet space galaxy universe computer internet phone mobile email
  password secret access login admin user test guest system server network data code
  black white slim big little small great good bad best better new old young first last
  number one two three four five six seven eight nine ten hundred thousand million
  january february march april may june july august september october november december
  monday tuesday wednesday thursday friday saturday sunday school college student
  teacher doctor nurse police fire army navy marine pilot captain chief boss office work
  job business company bank car truck bike bus train plane ship boat road street
  america london paris berlin texas florida california dallas boston chicago miami
  freedom liberty justice victory glory honor pride spirit energy nature beauty
  wonder story book paper pencil letter picture photo movie film star show game play
  sport team club ball goal match point score level stage round fight battle war
  peace blood bone skull rose thorn sword knife gun bullet bomb arrow shield armor
  castle tower bridge door window wall floor table chair bed room kitchen garden
  correct horse battery staple trouble double button rabbit carrot potato tomato
  orange purple yellow silver golden crystal shadow mirror window winter summer
  spring sunset sunrise rainbow thunder lightning tornado hurricane volcano desert
  jungle forest meadow valley canyon river stream ocean harbor island planet comet
  matrix phoenix dragon unicorn griffin wizard witch magic spell potion mystic oracle
  zombie vampire monster alien robot cyborg android galaxy cosmos nebula orbit rocket
  hammer anchor arrow eagle falcon raven crow owl swan dove parrot penguin panda koala
  zebra giraffe monkey gorilla elephant rhino hippo camel llama donkey mule bull ox
  buffalo bison moose elk badger otter beaver squirrel hamster ferret weasel lizard
  frog toad crab lobster shrimp octopus squid jelly coral pearl shell sand stone
  rock metal iron steel copper bronze brass chrome cobalt titan titanium platinum
  ruby emerald sapphire topaz opal jade amber ivory ebony velvet silk satin lace
  cotton denim leather rubber plastic glass marble granite concrete brick timber
  apple orange grape melon mango kiwi papaya plum pear lime coconut almond peanut
  walnut hazel olive basil mint sage thyme garlic onion pepper salt sugar spice vanilla
  cinnamon caramel butter cream milk bread toast cake pie muffin donut waffle pancake
  noodle pasta rice bean corn wheat barley oat honey jam jelly syrup juice soda water
  ice fire flame blaze spark ember ash smoke dust storm breeze gust frost mist fog haze
  shine glow flash beam ray dawn dusk twilight midnight noon hour minute second moment
  past future present today tomorrow yesterday week month year decade century
  north south east west left right up down top bottom front back inside outside
  open close start stop begin end enter exit go come run walk jump fly swim climb
  fall rise sit stand sleep wake eat drink cook bake wash clean build break fix make
  take give get keep hold let put set send bring carry pull push throw catch
  shoot kick hit punch strike win lose save spend buy sell pay cost price value
  happy sad angry calm brave bold proud shy wild free strong weak fast slow quick
  smart wise clever funny silly lazy busy easy hard soft rough smooth sharp dull
  bright dark loud quiet hot cold warm cool wet dry clean dirty fresh rotten sweet
  sour bitter salty spicy rich poor cheap dear true false real fake right wrong
  about after again air also america animal answer area away back base bear beautiful
  become began begin being believe below between black blood board book both bottom
  brave break bring brown build burn busy buy call came camp care carry case catch
  cause center certain chance change charge check child children choose church circle
  class clear climb clock close coast color common complete control corner could count
  course cover cross crowd cry cut danger dead deal dear deep desert design develop
  different direct discover distant divide doctor dollar done dress drive drop during
  early earth easy edge effect egg either electric element else empty enemy engine
  enough even event ever every exact example except experience eye face fact fair
  famous farm fast fat favorite fear feel feet few field figure fill final fine finger
  finish fit floor flow follow food foot force foreign form forward found free fresh
  front fruit full fun garden gas gather gave general gentle giant gift glad glass
  ground group grow guard guess guide half hand hang happen hat head hear heard heat
  heavy help here hidden high hill history hold hole holiday horse hospital hotel
  human hundred hungry hurry idea important inch indian iron jacket joke journey judge
  jump just key kind kingdom knew know land language large laugh law lead learn leave
  less letter lie lift line list listen lost loud lower lucky machine main major march
  mark market master matter meet member memory metal middle might mile milk mind
  minute miss model modern moment more most mother motor mountain move much music
  must name nation natural near neck need never next nice noise none nose note nothing
  notice ocean offer often only open order other over own page pain paint pair paper
  parent park part pass path pattern pay people perfect person picture piece place
  plain plan plant plastic please pocket poem police poor popular position possible
  pound practice prepare present press pretty print private problem produce promise
  proper protect proud provide public pull purpose quarter question quick quiet race
  radio ready reason record region remember repeat report rest result return ride
  ring river road roll root rope round row rule safe sail salt same sand save say
  science score season seat second seed seem sense sentence separate serve settle
  shape share shell shine shirt shoe shop short should shoulder shout sight sign
  silent simple since sing single sister size skill skin sleep slow smell smoke
  snake social soft soil soldier solution solve sound space speak special speed
  spell spend square stand station stay steam step stick still stone store story
  straight strange stream strength stretch string student study subject success
  suddenly suit supply support sure surface surprise sweet swim symbol system tail
  talk tall taste teach tell temperature term test thank thick thin thing think
  third thought through throw ticket tiny tire together tomorrow tone tool tooth
  total touch toward town track trade travel tree trip trouble truck trust try tube
  turn type uncle under unit until usual valley village visit voice wait walk want
  warm watch wave weather weight west wheel whole wide wild window wing wire wish
  wonder wood wooden worker worry would write yard yes yet young zero
`);

/** Common first names and surnames (English-speaking world): first names, then surnames. */
export const NAMES = words(`
  michael james john robert david william richard joseph thomas charles christopher
  daniel matthew anthony mark donald steven paul andrew joshua kenneth kevin brian
  george timothy ronald edward jason jeffrey ryan jacob gary nicholas eric jonathan
  stephen larry justin scott brandon benjamin samuel gregory alexander frank patrick
  raymond jack dennis jerry tyler aaron jose adam nathan henry douglas zachary peter
  kyle ethan walter noah jeremy christian keith roger terry gerald harold sean austin
  carl arthur lawrence dylan jesse jordan bryan billy joe bruce gabriel logan albert
  willie alan juan wayne elijah randy roy vincent ralph eugene russell bobby mason
  philip louis harry max oliver jake liam lucas leo oscar charlie alfie archie freddie
  mary patricia jennifer linda elizabeth barbara susan jessica sarah karen lisa nancy
  betty margaret sandra ashley kimberly emily donna michelle carol amanda dorothy
  melissa deborah stephanie rebecca sharon laura cynthia kathleen amy angela shirley
  anna brenda pamela emma nicole helen samantha katherine christine debra rachel
  carolyn janet catherine maria heather diane ruth julie olivia joyce virginia victoria
  kelly lauren christina joan evelyn judith megan andrea cheryl hannah jacqueline
  martha gloria teresa ann sara madison frances kathryn janice jean abigail alice judy
  sophia grace denise amber doris marilyn danielle beverly isabella theresa diana
  natalie brittany charlotte marie kayla alexis lori chloe lily mia ella ava zoe jessie
  jasmine tiffany alison holly molly bella daisy rosie poppy ruby sophie lucy kate
  smith johnson williams brown jones garcia miller davis rodriguez martinez hernandez
  lopez gonzalez wilson anderson taylor moore jackson martin lee perez thompson white
  harris sanchez clark ramirez lewis robinson walker young allen king wright scott
  torres nguyen hill flores green adams nelson baker hall rivera campbell mitchell
  carter roberts turner phillips evans collins stewart morris murphy cook rogers
  morgan cooper peterson bailey reed kelly howard cox ward richardson watson brooks
  wood james bennett gray hughes price sanders myers long ross foster
`);

/**
 * Common Russian words and names, Cyrillic, lowercase: words frequent in passwords first,
 * then names and everyday words, grouped by kind. The estimator also derives their Latin
 * transliterations ("lyubov") and their wrong-layout spellings ("ghbdtn" for «привет»).
 */
export const RUSSIAN_WORDS = words(`
  пароль привет любовь люблю солнышко солнце котик зайка мама папа киса малыш
  наташа саша маша настя катя лена оля таня света ира аня юля даша вика ксюша
  наталья александра мария анастасия екатерина елена ольга татьяна светлана ирина
  анна юлия дарья виктория ксения марина кристина алина алёна полина валентина
  галина людмила надежда вера любовь нина зоя лариса оксана яна карина диана
  максим александр сергей андрей алексей дмитрий иван михаил николай владимир
  евгений павел артём денис антон роман игорь олег виктор юрий вадим илья кирилл
  никита егор богдан тимур руслан стас вова дима миша коля паша женя лёша серёжа
  родина россия москва питер украина киев минск беларусь казань сочи крым урал
  сибирь волга нева дом семья мир жизнь счастье радость надежда мечта судьба
  душа сердце небо звезда луна земля море река лес поле цветок роза ромашка
  весна лето осень зима утро вечер ночь день год неделя месяц время
  кот кошка собака пёс волк лиса медведь заяц тигр лев орёл сокол ворон рыба
  дракон ангел демон бог чёрт король королева принц принцесса царь рыцарь
  друг подруга брат сестра сын дочь муж жена бабушка дедушка дети ребёнок
  красота сила воля свобода победа слава честь правда мечта игра работа школа
  машина компьютер телефон интернет почта сайт вход логин админ код ключ
  секрет тайна парень девушка девочка мальчик красавица красавчик милый
  милая любимый любимая родной родная хороший хорошая добрый злой умный
  весёлый грустный красный синий зелёный белый чёрный жёлтый золото серебро
  спартак зенит динамо цска локомотив футбол хоккей спорт музыка рок
  молоко хлеб чай кофе пиво водка вино сахар мёд шоколад конфета яблоко
  вишня клубника малина арбуз банан апельсин лимон огурец картошка
  кузнецов иванов смирнов попов васильев петров соколов михайлов новиков
  фёдоров морозов волков алексеев лебедев семёнов егоров павлов козлов
  мой моя моё твой твоя наш наша мы ты он она они я это всё всегда никогда навсегда
  корова лошадь котёнок щенок мышка птица зверь змея акула дельфин пингвин
  океан остров гора город деревня улица дорога мост замок башня окно дверь
  огонь вода воздух ветер дождь снег гроза радуга облако туман лёд
  сладкий сладкая зайчик зайчонок котёнок солнышко лапочка рыбка птичка
  ангелочек принцесса красотка умница кисуля малышка любимка
  марс венера юпитер космос галактика планета ракета
  танк самолёт поезд корабль лодка велосипед мотоцикл
  победитель чемпион герой воин солдат охотник рыбак
  школьник студент учитель врач доктор директор начальник
  весна лето осень зима январь февраль март апрель май июнь июль август сентябрь
  октябрь ноябрь декабрь понедельник пятница суббота воскресенье
  андрюша серёга вадик витя валера гена гоша гриша костя лёха миха петя рома
  слава толя федя юра яша аленка алёнка ангелина вероника виталина влада
  евгения жанна инна карина катюша лиза людочка маргарита милана настенька
  ника олеся полинка ульяна юлечка
`);
