/** Ready-made wheels, EN and RU. Lines use the chance syntax of `_wheel-list.ts`. */

export type WheelMode = "keep" | "remove" | "stock" | "knockout";

export interface WheelTemplate {
  id: string;
  name: string;
  mode: WheelMode;
  lines: string[];
}

const seq = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

const RU: WheelTemplate[] = [
  { id: "yes-no", name: "Да или нет", mode: "keep", lines: ["Да", "Нет"] },
  {
    id: "yes-no-later",
    name: "Да, нет, позже",
    mode: "keep",
    lines: ["Да", "Нет", "Не сейчас", "Спроси ещё раз *0.5"],
  },
  { id: "1-10", name: "Числа от 1 до 10", mode: "keep", lines: seq(10) },
  { id: "1-100", name: "Числа от 1 до 100", mode: "keep", lines: seq(100) },
  {
    id: "names",
    name: "Имена: кто идёт к доске",
    mode: "remove",
    lines: ["Аня", "Борис", "Вика", "Глеб", "Даша", "Егор", "Женя", "Злата", "Илья", "Катя"],
  },
  {
    id: "prizes-odds",
    name: "Призы с шансами в процентах",
    mode: "keep",
    lines: [
      "Главный приз | 1%",
      "Скидка 30 % | 4%",
      "Скидка 10 % | 25%",
      "Бесплатная доставка | 20%",
      "Подарок к заказу | 15%",
      "Попробуйте ещё раз | 35%",
    ],
  },
  {
    id: "prizes-stock",
    name: "Призы, которые кончаются",
    mode: "stock",
    lines: ["Наушники", "Футболка *3", "Кружка *5", "Блокнот *8", "Стикеры *20"],
  },
  {
    id: "knockout",
    name: "Игры на вылет",
    mode: "knockout",
    lines: ["Шахматы", "Гонки", "Пазл", "Викторина", "Платформер", "Стратегия", "Хоррор"],
  },
  {
    id: "tickets",
    name: "На вылет с билетами",
    mode: "knockout",
    lines: ["Аня *5", "Борис *3", "Вика *2", "Глеб *1"],
  },
  {
    id: "food",
    name: "Что поесть",
    mode: "keep",
    lines: ["Пицца", "Суши", "Бургеры", "Том-ям", "Паста", "Шаурма", "Пельмени", "Салат"],
  },
  {
    id: "evening",
    name: "Чем заняться вечером",
    mode: "keep",
    lines: [
      "Кино",
      "Настолка",
      "Прогулка",
      "Книга",
      "Приготовить новое блюдо",
      "Созвониться с друзьями",
      "Спорт",
      "Лечь пораньше",
    ],
  },
  {
    id: "chores",
    name: "Дела по дому",
    mode: "remove",
    lines: ["Посуда", "Пыль", "Полы", "Мусор", "Стирка", "Ужин"],
  },
  {
    id: "forfeits",
    name: "Фанты",
    mode: "remove",
    lines: [
      "Спеть припев",
      "Станцевать 30 секунд",
      "Рассказать анекдот",
      "Изобразить животное",
      "Сказать тост",
      "Прочитать стихотворение",
      "Пять приседаний",
      "Сделать комплимент соседу",
    ],
  },
  {
    id: "new-year-forfeits",
    name: "Новогодние фанты",
    mode: "remove",
    lines: [
      "Прочитать стишок Деду Морозу",
      "Спеть куплет «В лесу родилась ёлочка»",
      "Изобразить снеговика, пока все считают до десяти",
      "Пожелать соседу слева три вещи на новый год",
      "Рассказать, какой подарок был лучшим в детстве",
      "Станцевать под бой курантов из телефона",
      "Нарисовать символ года с закрытыми глазами",
      "Сказать тост за уходящий год",
      "Повесить на ёлку игрушку, не вставая со стула",
      "Назвать пять новогодних фильмов за 30 секунд",
    ],
  },
  {
    id: "warmup",
    name: "Физкультминутка",
    mode: "keep",
    lines: [
      "10 приседаний",
      "Потянуться вверх",
      "10 прыжков",
      "Наклоны в стороны",
      "Ходьба на месте",
      "Вращения руками",
    ],
  },
  {
    id: "truth-dare",
    name: "Правда или действие",
    mode: "keep",
    lines: ["Правда", "Действие"],
  },
  {
    id: "colors",
    name: "Цвета",
    mode: "keep",
    lines: ["Красный", "Оранжевый", "Жёлтый", "Зелёный", "Голубой", "Синий", "Фиолетовый"],
  },
  {
    id: "letters",
    name: "Буквы для игры в слова",
    mode: "keep",
    // Без Ё, Й, Ъ, Ы, Ь: на них почти нет слов.
    lines: [..."АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ"],
  },
  {
    id: "weekdays",
    name: "Дни недели",
    mode: "keep",
    lines: ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"],
  },
  {
    id: "months",
    name: "Месяцы",
    mode: "keep",
    lines: [
      "Январь",
      "Февраль",
      "Март",
      "Апрель",
      "Май",
      "Июнь",
      "Июль",
      "Август",
      "Сентябрь",
      "Октябрь",
      "Ноябрь",
      "Декабрь",
    ],
  },
  {
    id: "genres",
    name: "Жанры кино",
    mode: "keep",
    lines: [
      "Комедия",
      "Драма",
      "Триллер",
      "Фантастика",
      "Детектив",
      "Ужасы",
      "Мультфильм",
      "Документальное",
    ],
  },
];

const EN: WheelTemplate[] = [
  { id: "yes-no", name: "Yes or no", mode: "keep", lines: ["Yes", "No"] },
  {
    id: "yes-no-later",
    name: "Yes, no, later",
    mode: "keep",
    lines: ["Yes", "No", "Not now", "Ask again *0.5"],
  },
  { id: "1-10", name: "Numbers 1 to 10", mode: "keep", lines: seq(10) },
  { id: "1-100", name: "Numbers 1 to 100", mode: "keep", lines: seq(100) },
  {
    id: "names",
    name: "Names: who goes next",
    mode: "remove",
    lines: ["Ava", "Ben", "Chloe", "Daniel", "Ella", "Finn", "Grace", "Hugo", "Iris", "Jack"],
  },
  {
    id: "prizes-odds",
    name: "Prizes with percent odds",
    mode: "keep",
    lines: [
      "Grand prize | 1%",
      "30% off | 4%",
      "10% off | 25%",
      "Free shipping | 20%",
      "Free gift | 15%",
      "Try again | 35%",
    ],
  },
  {
    id: "prizes-stock",
    name: "Prizes that run out",
    mode: "stock",
    lines: ["Headphones", "T-shirt *3", "Mug *5", "Notebook *8", "Stickers *20"],
  },
  {
    id: "knockout",
    name: "Games, knockout",
    mode: "knockout",
    lines: ["Chess", "Racing", "Puzzle", "Trivia", "Platformer", "Strategy", "Horror"],
  },
  {
    id: "tickets",
    name: "Knockout with tickets",
    mode: "knockout",
    lines: ["Ava *5", "Ben *3", "Chloe *2", "Daniel *1"],
  },
  {
    id: "food",
    name: "What to eat",
    mode: "keep",
    lines: ["Pizza", "Sushi", "Burgers", "Thai", "Pasta", "Tacos", "Dumplings", "Salad"],
  },
  {
    id: "chores",
    name: "Chores",
    mode: "remove",
    lines: ["Dishes", "Dusting", "Floors", "Trash", "Laundry", "Dinner"],
  },
  {
    id: "christmas-party",
    name: "Christmas party dares",
    mode: "remove",
    lines: [
      "Sing the chorus of a Christmas song",
      "Do your best reindeer impression",
      "Tell the story of your worst gift",
      "Give a toast to the year that is ending",
      "Name five Christmas films in 30 seconds",
      "Draw a snowman with your eyes closed",
      "Say one good thing about the person on your left",
      "Wear a paper crown until the next spin",
    ],
  },
  {
    id: "truth-dare",
    name: "Truth or dare",
    mode: "keep",
    lines: ["Truth", "Dare"],
  },
  {
    id: "letters",
    name: "Letters A to Z",
    mode: "keep",
    lines: [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"],
  },
  {
    id: "weekdays",
    name: "Days of the week",
    mode: "keep",
    lines: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
  },
];

export function wheelTemplates(lang: "en" | "ru"): WheelTemplate[] {
  return lang === "ru" ? RU : EN;
}
