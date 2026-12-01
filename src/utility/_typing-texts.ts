/**
 * Passages for the connected-text mode of the typing test. All are in the public domain and
 * copied from Wikisource; quotes, dashes and dots are replaced with the characters a keyboard
 * types ('"', "-", "...").
 */

export interface TypingPassage {
  source: string;
  text: string;
}

export const PASSAGES_RU: readonly TypingPassage[] = [
  {
    source: "А. П. Чехов, «Дама с собачкой»",
    text: "Говорили, что на набережной появилось новое лицо: дама с собачкой. Дмитрий Дмитрич Гуров, проживший в Ялте уже две недели и привыкший тут, тоже стал интересоваться новыми лицами. Сидя в павильоне у Верне, он видел, как по набережной прошла молодая дама, невысокого роста блондинка, в берете; за нею бежал белый шпиц.",
  },
  {
    source: "А. П. Чехов, «Дама с собачкой»",
    text: "Ялта была едва видна сквозь утренний туман, на вершинах гор неподвижно стояли белые облака. Листва не шевелилась на деревьях, кричали цикады, и однообразный, глухой шум моря, доносившийся снизу, говорил о покое, о вечном сне, какой ожидает нас.",
  },
  {
    source: "Л. Н. Толстой, «Анна Каренина»",
    text: "На третий день после ссоры князь Степан Аркадьич Облонский - Стива, как его звали в свете, - в обычный час, то есть в восемь часов утра, проснулся не в спальне жены, а в своем кабинете, на сафьянном диване. Он повернул свое полное, выхоленное тело на пружинах дивана, как бы желая опять заснуть надолго, с другой стороны крепко обнял подушку и прижался к ней щекой; но вдруг вскочил, сел на диван и открыл глаза.",
  },
  {
    source: "М. Ю. Лермонтов, «Тамань»",
    text: 'Тамань - самый скверный городишко из всех приморских городов России. Я там чуть-чуть не умер с голода, да еще вдобавок меня хотели утопить. Я приехал на перекладной тележке поздно ночью. Ямщик остановил усталую тройку у ворот единственного каменного дома, что при въезде. Часовой, черноморский казак, услышав звон колокольчика, закричал спросонья диким голосом: "Кто идет?" Вышел урядник и десятник.',
  },
  {
    source: "М. Ю. Лермонтов, «Тамань»",
    text: "Полный месяц светил на камышовую крышу и белые стены моего нового жилища; на дворе, обведенном оградой из булыжника, стояла избочась другая лачужка, менее и древнее первой. Берег обрывом спускался к морю почти у самых стен ее, и внизу с беспрерывным ропотом плескались темно-синие волны. Луна тихо смотрела на беспокойную, но покорную ей стихию, и я мог различить при свете ее, далеко от берега, два корабля, которых черные снасти, подобно паутине, неподвижно рисовались на бледной черте небосклона.",
  },
  {
    source: "А. С. Пушкин, «Капитанская дочка»",
    text: "В это время батюшка нанял для меня француза, мосье Бопре, которого выписали из Москвы вместе с годовым запасом вина и прованского масла.",
  },
  {
    source: "А. С. Пушкин, «Метель»",
    text: "Марья Гавриловна была воспитана на французских романах, и следственно была влюблена. Предмет, избранный ею, был бедный армейский прапорщик, находившийся в отпуску в своей деревне. Само по себе разумеется, что молодой человек пылал равною страстию, и что родители его любезной, заметя их взаимную склонность, запретили дочери о нем и думать, а его принимали хуже, нежели отставного заседателя.",
  },
  {
    source: "А. С. Пушкин, «Станционный смотритель»",
    text: "Кто не проклинал станционных смотрителей, кто с ними не бранивался? Кто, в минуту гнева, не требовал от них роковой книги, дабы вписать в оную свою бесполезную жалобу на притеснение, грубость и неисправность? Кто не почитает их извергами человеческого рода, равными покойным подъячим или, по крайней мере, муромским разбойникам? Будем однако справедливы, постараемся войти в их положение, и может быть, станем судить о них гораздо снисходительнее.",
  },
  {
    source: "И. С. Тургенев, «Муму»",
    text: "В одной из отдаленных улиц Москвы, в сером доме с белыми колоннами, антресолью и покривившимся балконом, жила некогда барыня, вдова, окруженная многочисленною дворней. Сыновья ее служили в Петербурге, дочери вышли замуж; она выезжала редко и уединенно доживала последние годы своей скупой и скучающей старости. День ее, нерадостный и ненастный, давно прошел; но и вечер ее был чернее ночи.",
  },
  {
    source: "И. С. Тургенев, «Муму»",
    text: "Крепко не полюбилось ему сначала его новое житье. С детства привык он к полевым работам, к деревенскому быту. Отчужденный несчастьем своим от сообщества людей, он вырос немой и могучий, как дерево растет на плодородной земле...",
  },
  {
    source: "И. С. Тургенев, «Бежин луг»",
    text: "Был прекрасный июльский день, один из тех дней, которые случаются только тогда, когда погода установилась надолго. С самого раннего утра небо ясно; утренняя заря не пылает пожаром: она разливается кротким румянцем. Солнце - не огнистое, не раскаленное, как во время знойной засухи, не тускло-багровое, как перед бурей, но светлое и приветно лучезарное - мирно всплывает под узкой и длинной тучкой, свежо просияет и погрузится в лиловый ее туман.",
  },
  {
    source: "А. П. Чехов, «Каштанка»",
    text: "Молодая рыжая собака - помесь такса с дворняжкой - очень похожая мордой на лисицу, бегала взад и вперёд по тротуару и беспокойно оглядывалась по сторонам. Изредка она останавливалась и, плача, приподнимая то одну озябшую лапу, то другую, старалась дать себе отчёт: как это могло случиться, что она заблудилась?",
  },
  {
    source: "Н. В. Гоголь, «Страшная месть»",
    text: "Глядишь, и не знаешь, идет или не идет его величавая ширина, и чудится, будто весь вылит он из стекла, и будто голубая зеркальная дорога, без меры в ширину, без конца в длину, реет и вьется по зеленому миру. Любо тогда и жаркому солнцу оглядеться с вышины и погрузить лучи в холод стеклянных вод и прибережным лесам ярко отсветиться в водах. Зеленокудрые! они толпятся вместе с полевыми цветами к водам и, наклонившись, глядят в них и не наглядятся, и не налюбуются светлым своим зраком, и усмехаются к нему, и приветствуют его, кивая ветвями.",
  },
];

export const PASSAGES_EN: readonly TypingPassage[] = [
  {
    source: "Lewis Carroll, Alice’s Adventures in Wonderland",
    text: 'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, "and what is the use of a book," thought Alice, "without pictures or conversations?"',
  },
  {
    source: "Lewis Carroll, Alice’s Adventures in Wonderland",
    text: "So she was considering in her own mind, (as well as she could, for the hot day made her feel very sleepy and stupid,) whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a white rabbit with pink eyes ran close by her.",
  },
  {
    source: "Lewis Carroll, Alice’s Adventures in Wonderland",
    text: 'There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself, "Oh dear! Oh dear! I shall be too late!"',
  },
  {
    source: "Herman Melville, Moby-Dick",
    text: "Call me Ishmael. Some years ago - never mind how long precisely - having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world.",
  },
  {
    source: "Herman Melville, Moby-Dick",
    text: "Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; and especially whenever my hypos get such an upper hand of me, that it requires a strong moral principle to prevent me from deliberately stepping into the street, and methodically knocking people's hats off - then, I account it high time to get to sea as soon as I can.",
  },
  {
    source: "Herman Melville, Moby-Dick",
    text: "Circumambulate the city of a dreamy Sabbath afternoon. Go from Corlears Hook to Coenties Slip, and from thence, by Whitehall, northward. What do you see? - Posted like silent sentinels all around the town, stand thousands upon thousands of mortal men fixed in ocean reveries.",
  },
  {
    source: "Herman Melville, Moby-Dick",
    text: "But look! here come more crowds, pacing straight for the water, and seemingly bound for a dive. Strange! Nothing will content them but the extremest limit of the land; loitering under the shady lee of yonder warehouses will not suffice. No. They must get just as nigh the water as they possibly can without falling in.",
  },
];
