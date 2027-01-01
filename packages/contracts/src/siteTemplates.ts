/*
 * WS-7 (owner 31/12): ready-made website templates by kind of school, like Odoo's themes. A
 * template is plain data — pages of typed blocks (never HTML), a WS-6 mega menu tree and a bar of
 * 3 floating buttons, in Vietnamese and English — written by OGC in its own words. Applying one
 * adds its pages as DRAFTS (the school replaces the words and photos, then sends them for review,
 * WS-5); the menu, the buttons and the suggested style are taken only by a publisher.
 *
 * Text in [brackets] is for the school to replace (numbers, names, addresses). Testimonials are
 * empty frames, never invented quotes. Photos are left empty: the editor asks for them.
 */
import {
  type SiteBlock,
  type SiteCtaBarItem,
  type SiteLink,
  type SiteMenuColumn,
  type SiteMenuFeature,
  type SiteMenuItem,
  type SiteStatIcon,
  type SiteTopBar,
  type SiteFooterColumn,
  type Txt,
} from "./site.js";

export interface SiteTemplatePage {
  slug: string;
  title: Txt;
  description: Txt;
  blocks: SiteBlock[];
}
export interface SiteTemplate {
  key: string;
  name: Txt;
  /** who it is for */
  audience: Txt;
  note: Txt;
  /** the suggested style (SITE_STYLE_PRESETS) */
  preset: string;
  /** the first page is the home page */
  pages: SiteTemplatePage[];
  menu: SiteMenuItem[];
  menuCta: SiteLink | null;
  ctaBar: SiteCtaBarItem[];
  /** WS-10: the bar above the header (the hotline is the site's contact phone) */
  topBar?: SiteTopBar | null;
  /** WS-11: columns of links in the footer (set with the menu) */
  footerColumns?: SiteFooterColumn[];
}

// ── small builders (ids are unique within a page) ─────────────────────────────────────────
const T = (vi: string, en: string): Txt => ({ vi, en });
const L = (vi: string, en: string, href: string): SiteLink => ({ label: T(vi, en), href });
const E = T("", "");
const hero = (
  vi: string,
  en: string,
  subVi: string,
  subEn: string,
  buttons: SiteLink[],
  align: "left" | "center" = "left",
): SiteBlock => ({
  id: "hero",
  kind: "hero",
  title: T(vi, en),
  subtitle: T(subVi, subEn),
  image: null,
  buttons,
  align,
});
const heading = (
  id: string,
  vi: string,
  en: string,
  align: "left" | "center" = "left",
): SiteBlock => ({
  id,
  kind: "heading",
  text: T(vi, en),
  level: 2,
  align,
});
const text = (
  id: string,
  vi: string,
  en: string,
  align: "left" | "center" = "left",
): SiteBlock => ({
  id,
  kind: "text",
  text: T(vi, en),
  align,
});
const columns = (
  id: string,
  title: Txt,
  items: [string, string, string, string][],
  bg?: "light",
): SiteBlock => ({
  id,
  kind: "columns",
  title,
  items: items.map(([a, b, c, d]) => ({ title: T(a, b), text: T(c, d) })),
  ...(bg ? { bg } : {}),
});
const cards = (
  id: string,
  title: Txt,
  items: [string, string, string, string, string][],
  bg?: "light",
): SiteBlock => ({
  id,
  kind: "cards",
  title,
  items: items.map(([a, b, c, d, href]) => ({ image: null, title: T(a, b), text: T(c, d), href })),
  ...(bg ? { bg } : {}),
});
const stats = (id: string, title: Txt, items: [string, string, string][]): SiteBlock => ({
  id,
  kind: "stats",
  title,
  items: items.map(([value, vi, en]) => ({ value, label: T(vi, en) })),
  bg: "brand",
});
/** WS-10: numbers with icons */
const statsIcons = (
  id: string,
  title: Txt,
  items: [string, string, string, SiteStatIcon][],
): SiteBlock => ({
  id,
  kind: "stats",
  title,
  items: items.map(([value, vi, en, icon]) => ({ value, label: T(vi, en), icon })),
  bg: "brand",
});
/** logos to add (the school's own): an empty frame, running along or in a grid */
const logos = (id: string, title: Txt, scroll: boolean, bg?: "light"): SiteBlock => ({
  id,
  kind: "logos",
  title,
  items: [],
  scroll,
  ...(bg ? { bg } : {}),
});
const imageText = (
  id: string,
  side: "left" | "right",
  title: Txt,
  body: Txt,
  button: SiteLink | null,
): SiteBlock => ({ id, kind: "image_text", image: null, side, title, text: body, button });
const faq = (id: string, items: [string, string, string, string][]): SiteBlock => ({
  id,
  kind: "faq",
  title: T("Câu hỏi thường gặp", "Frequently asked questions"),
  items: items.map(([a, b, c, d]) => ({ q: T(a, b), a: T(c, d) })),
});
const ctaBand = (id: string, title: Txt, body: Txt, button: SiteLink): SiteBlock => ({
  id,
  kind: "cta_band",
  title,
  text: body,
  button,
});
const gallery = (id: string, title: Txt, n: number): SiteBlock => ({
  id,
  kind: "gallery",
  title,
  items: Array.from({ length: n }, () => ({ image: null, caption: E })),
});
/** an empty frame for real words: quotes are never invented */
const voices = (id: string, title: Txt): SiteBlock => ({
  id,
  kind: "testimonial",
  title,
  items: [
    {
      quote: E,
      name: "",
      role: T("[Phụ huynh lớp …]", "[Parent, grade …]"),
    },
  ],
});
const news = (id: string, title: Txt, max = 3): SiteBlock => ({
  id,
  kind: "news",
  title,
  category: null,
  max,
  style: "cards",
  more: true,
});
const events = (id: string, title: Txt, max = 3): SiteBlock => ({ id, kind: "events", title, max });
/** interests are filled from the school's catalog when the template is applied */
const form = (id: string, title: Txt, body: Txt): SiteBlock => ({
  id,
  kind: "form",
  title,
  text: body,
  interests: [],
  askGrade: true,
  button: T("Gửi", "Send"),
  thanks: T(
    "Cảm ơn anh/chị! Nhà trường sẽ liên hệ trong 1–2 ngày làm việc.",
    "Thank you! The school will contact you within 1–2 working days.",
  ),
  bg: "light",
});
/** filled from the site's contact settings when the template is applied */
const contact = (id: string): SiteBlock => ({
  id,
  kind: "contact",
  title: T("Liên hệ", "Contact us"),
  address: T("[Địa chỉ của trường]", "[The school's address]"),
  phone: "",
  email: "",
  zalo: "",
  hours: T("Thứ Hai – Thứ Sáu, 7:30 – 17:00", "Monday – Friday, 7:30 am – 5:00 pm"),
});
const col = (vi: string, en: string, links: SiteLink[]): SiteMenuColumn => ({
  title: T(vi, en),
  links,
});
const mega = (
  vi: string,
  en: string,
  cols: SiteMenuColumn[],
  feature: SiteMenuFeature | null,
): SiteMenuItem => ({
  label: T(vi, en),
  href: "",
  children: [],
  style: "mega",
  columns: cols,
  feature,
});
const dropdown = (vi: string, en: string, href: string, children: SiteLink[]): SiteMenuItem => ({
  label: T(vi, en),
  href,
  children,
  style: "dropdown",
  columns: [],
  feature: null,
});
const visitCard = (href: string): SiteMenuFeature => ({
  kind: "custom",
  image: null,
  title: T("Tham quan trường", "Visit the school"),
  text: T(
    "Gặp thầy cô, đi một vòng lớp học và hỏi mọi điều anh/chị quan tâm.",
    "Meet the teachers, walk through the classrooms and ask us anything.",
  ),
  cta: L("Đặt lịch", "Book a visit", href),
});
const bar = (a: SiteCtaBarItem, b: SiteCtaBarItem, c: SiteCtaBarItem) => [a, b, c];
const enquire = (href: string): SiteCtaBarItem => ({
  ...L("Tư vấn", "Enquire", href),
  icon: "chat",
});
const apply = (href: string): SiteCtaBarItem => ({
  ...L("Ứng tuyển", "Apply", href),
  icon: "apply",
});
const visit = (href: string): SiteCtaBarItem => ({
  ...L("Tham quan", "Visit", href),
  icon: "visit",
});

// ── 1. bilingual K-12 school ──────────────────────────────────────────────────────────────
const k12: SiteTemplate = {
  key: "k12-bilingual",
  name: T("Trường K–12 song ngữ", "Bilingual K–12 school"),
  audience: T(
    "Trường liên cấp từ mầm non đến THPT, dạy song ngữ",
    "Through-schools from kindergarten to grade 12, taught in two languages",
  ),
  note: T(
    "6 trang: Trang chủ, Giới thiệu, Học thuật, Tuyển sinh, Đời sống học sinh, Liên hệ. Menu 4 mục chính dạng mega menu, header gọn kiểu trường quốc tế.",
    "6 pages: Home, About, Academics, Admissions, Student life, Contact. A 4-item mega menu, a compact international-school header.",
  ),
  preset: "modern",
  pages: [
    {
      slug: "trang-chu",
      title: T("Trang chủ", "Home"),
      description: T(
        "[Tên trường] — trường song ngữ từ mầm non đến lớp 12 tại [thành phố].",
        "[School name] — a bilingual school from kindergarten to grade 12 in [city].",
      ),
      blocks: [
        hero(
          "Học bằng hai ngôn ngữ, lớn lên với một bản lĩnh",
          "Two languages, one confident learner",
          "Chương trình song ngữ liên cấp, lớp học nhỏ và thầy cô theo sát từng em.",
          "A bilingual programme from kindergarten to grade 12, small classes and teachers who know every child.",
          [
            L("Đặt lịch tham quan", "Book a visit", "page:tuyen-sinh"),
            L("Khám phá chương trình", "Our programmes", "page:hoc-thuat"),
          ],
        ),
        stats("stats", E, [
          ["[15+]", "năm thành lập", "years"],
          ["[1.000+]", "học sinh", "students"],
          ["[1:12]", "giáo viên : học sinh", "teacher : students"],
          ["[95%]", "học sinh tiếp tục bậc đại học", "go on to university"],
        ]),
        columns("why", T("Vì sao phụ huynh chọn chúng tôi", "Why families choose us"), [
          [
            "Song ngữ thực chất",
            "Truly bilingual",
            "Các môn học được dạy bằng tiếng Việt và tiếng Anh theo kế hoạch rõ ràng cho từng cấp.",
            "Subjects are taught in Vietnamese and English, with a clear plan for every stage.",
          ],
          [
            "Học qua trải nghiệm",
            "Learning by doing",
            "Dự án, thí nghiệm và hoạt động ngoài lớp giúp kiến thức gắn với đời sống.",
            "Projects, experiments and trips connect what children learn with the world around them.",
          ],
          [
            "Mỗi em được biết tên",
            "Every child is known",
            "Lớp nhỏ, giáo viên chủ nhiệm và cố vấn theo dõi tiến bộ của từng học sinh.",
            "Small classes, homeroom teachers and advisors follow each student's progress.",
          ],
        ]),
        cards(
          "stages",
          T("Các cấp học", "Our schools"),
          [
            [
              "Mầm non",
              "Early years",
              "Từ [2] tuổi: học qua chơi, tiếng Anh tự nhiên mỗi ngày.",
              "From age [2]: learning through play, English every day.",
              "page:hoc-thuat",
            ],
            [
              "Tiểu học",
              "Primary",
              "Lớp 1–5: nền tảng đọc, viết, toán và tư duy khoa học.",
              "Grades 1–5: strong foundations in reading, writing, maths and science.",
              "page:hoc-thuat",
            ],
            [
              "Trung học cơ sở",
              "Middle school",
              "Lớp 6–9: học theo dự án, phát triển kỹ năng tự học.",
              "Grades 6–9: project-based learning and independent study skills.",
              "page:hoc-thuat",
            ],
            [
              "Trung học phổ thông",
              "High school",
              "Lớp 10–12: định hướng đại học trong nước và quốc tế.",
              "Grades 10–12: preparing for universities at home and abroad.",
              "page:hoc-thuat",
            ],
          ],
          "light",
        ),
        imageText(
          "life",
          "right",
          T("Ngoài giờ học", "Beyond the classroom"),
          T(
            "Câu lạc bộ, thể thao, nghệ thuật và hoạt động cộng đồng giúp các em tìm ra điều mình yêu thích.\n\n- [Số] câu lạc bộ\n- Giải thể thao liên trường\n- Hoạt động phục vụ cộng đồng",
            "Clubs, sport, the arts and service help every student find what they love.\n\n- [Number] clubs\n- Inter-school sports\n- Community service",
          ),
          L("Đời sống học sinh", "Student life", "page:doi-song"),
        ),
        news("news", T("Tin mới", "Latest news")),
        events("events", T("Sự kiện sắp tới", "Coming events")),
        voices("voices", T("Phụ huynh nói gì", "What parents say")),
        ctaBand(
          "cta",
          T("Đến thăm trường", "Come and visit"),
          T(
            "Tham quan vào sáng thứ Bảy hằng tuần, có tư vấn tuyển sinh.",
            "Tours every Saturday morning, with an admissions adviser.",
          ),
          L("Đặt lịch tham quan", "Book a visit", "page:tuyen-sinh"),
        ),
      ],
    },
    {
      slug: "gioi-thieu",
      title: T("Giới thiệu", "About us"),
      description: T(
        "Sứ mệnh, giá trị và đội ngũ của [Tên trường].",
        "The mission, values and people of [School name].",
      ),
      blocks: [
        hero(
          "Về chúng tôi",
          "About us",
          "[Một câu giới thiệu ngắn về lịch sử và tinh thần của trường.]",
          "[One sentence on the school's story and spirit.]",
          [],
          "center",
        ),
        heading("letter-h", "Thư ngỏ của Hiệu trưởng", "A letter from the Head of School"),
        text(
          "letter",
          "[Lời chào của Hiệu trưởng: vì sao trường ra đời, trường mong học sinh trở thành người như thế nào, và lời mời phụ huynh đến thăm.]\n\n**[Họ tên]**, Hiệu trưởng",
          "[A welcome from the Head: why the school began, who we hope our students become, and an invitation to visit.]\n\n**[Name]**, Head of School",
        ),
        columns(
          "values",
          T("Sứ mệnh và giá trị", "Mission and values"),
          [
            [
              "Sứ mệnh",
              "Mission",
              "[Điều trường cam kết làm cho mỗi học sinh.]",
              "[What the school promises every student.]",
            ],
            [
              "Tầm nhìn",
              "Vision",
              "[Trường muốn trở thành nơi như thế nào sau 10 năm.]",
              "[What the school wants to be in ten years.]",
            ],
            [
              "Giá trị",
              "Values",
              "Tôn trọng · Trách nhiệm · Ham học hỏi · Tử tế",
              "Respect · Responsibility · Curiosity · Kindness",
            ],
          ],
          "light",
        ),
        imageText(
          "team",
          "left",
          T("Đội ngũ giáo viên", "Our teachers"),
          T(
            "[Số] giáo viên Việt Nam và quốc tế, được đào tạo chuyên môn và bồi dưỡng thường xuyên.",
            "[Number] Vietnamese and international teachers, qualified and learning all the time.",
          ),
          null,
        ),
        gallery("campus", T("Khuôn viên", "Our campus"), 6),
      ],
    },
    {
      slug: "hoc-thuat",
      title: T("Học thuật", "Academics"),
      description: T(
        "Chương trình song ngữ từ mầm non đến lớp 12.",
        "Our bilingual programme from kindergarten to grade 12.",
      ),
      blocks: [
        hero(
          "Chương trình học",
          "Academics",
          "Một lộ trình liền mạch, mỗi cấp học có mục tiêu riêng.",
          "One continuous path, with clear goals at every stage.",
          [L("Đăng ký tư vấn", "Enquire", "page:tuyen-sinh")],
        ),
        cards("stages", T("Các cấp học", "Stages"), [
          [
            "Mầm non",
            "Early years",
            "[Độ tuổi, số buổi tiếng Anh mỗi tuần, điểm nổi bật.]",
            "[Ages, English sessions a week, highlights.]",
            "",
          ],
          [
            "Tiểu học",
            "Primary",
            "[Chương trình, ngôn ngữ giảng dạy, điểm nổi bật.]",
            "[Curriculum, languages, highlights.]",
            "",
          ],
          [
            "Trung học cơ sở",
            "Middle school",
            "[Chương trình, dự án, câu lạc bộ học thuật.]",
            "[Curriculum, projects, academic clubs.]",
            "",
          ],
          [
            "Trung học phổ thông",
            "High school",
            "[Chương trình, chứng chỉ, tư vấn đại học.]",
            "[Curriculum, qualifications, university guidance.]",
            "",
          ],
        ]),
        columns(
          "approach",
          T("Cách chúng tôi dạy", "How we teach"),
          [
            [
              "Hai ngôn ngữ",
              "Two languages",
              "Tiếng Việt và tiếng Anh cùng phát triển, không ngôn ngữ nào bị bỏ lại.",
              "Vietnamese and English grow together; neither is left behind.",
            ],
            [
              "Khoa học & công nghệ",
              "Science & technology",
              "Phòng thí nghiệm, lập trình và dự án STEM từ tiểu học.",
              "Labs, coding and STEM projects from primary school.",
            ],
            [
              "Đánh giá vì sự tiến bộ",
              "Assessment for growth",
              "Nhận xét rõ ràng, phụ huynh theo dõi được kết quả của con.",
              "Clear feedback, and parents can follow their child's progress.",
            ],
          ],
          "light",
        ),
        imageText(
          "library",
          "right",
          T("Thư viện và phòng học", "Library and classrooms"),
          T(
            "[Mô tả ngắn cơ sở vật chất phục vụ học tập.]",
            "[A short note on the learning spaces.]",
          ),
          null,
        ),
        faq("faq", [
          [
            "Học sinh mới chưa giỏi tiếng Anh có theo được không?",
            "Can a child with little English join?",
            "[Cách trường hỗ trợ học sinh mới về ngôn ngữ.]",
            "[How the school supports new students with English.]",
          ],
          [
            "Học sinh có học chương trình của Bộ GD&ĐT không?",
            "Do students follow the national curriculum?",
            "[Trả lời theo chương trình của trường.]",
            "[Answer for the school's curriculum.]",
          ],
        ]),
      ],
    },
    {
      slug: "tuyen-sinh",
      title: T("Tuyển sinh", "Admissions"),
      description: T(
        "Quy trình nhập học, học phí và đăng ký tham quan.",
        "How to apply, fees and visits.",
      ),
      blocks: [
        hero(
          "Tuyển sinh năm học [2027–2028]",
          "Admissions [2027–2028]",
          "Chúng tôi đồng hành cùng gia đình từ buổi tham quan đầu tiên.",
          "We walk with your family from the very first visit.",
          [L("Đăng ký tư vấn", "Enquire", "#form")],
        ),
        columns(
          "steps",
          T("4 bước nhập học", "Four steps to join"),
          [
            [
              "1. Tìm hiểu",
              "1. Discover",
              "Đăng ký tư vấn hoặc tham quan trường.",
              "Send an enquiry or book a visit.",
            ],
            [
              "2. Đánh giá đầu vào",
              "2. Assessment",
              "Học sinh làm bài đánh giá và gặp giáo viên.",
              "Your child sits a short assessment and meets a teacher.",
            ],
            [
              "3. Nhận kết quả",
              "3. Offer",
              "Nhà trường gửi kết quả và hồ sơ nhập học.",
              "We send the result and the enrolment pack.",
            ],
            [
              "4. Nhập học",
              "4. Enrol",
              "Hoàn tất hồ sơ, học phí và ngày bắt đầu.",
              "Complete the forms, fees and start date.",
            ],
          ],
          "light",
        ),
        {
          id: "fees",
          kind: "callout",
          tone: "info",
          title: T("Học phí và học bổng", "Fees and scholarships"),
          text: T(
            "[Biểu phí năm học, các khoản giảm cho anh chị em và học bổng — hoặc mời phụ huynh liên hệ để nhận biểu phí.]",
            "[Annual fees, sibling discounts and scholarships — or ask parents to contact us for the fee schedule.]",
          ),
        },
        events("events", T("Ngày hội và buổi tham quan", "Open days and tours")),
        faq("faq", [
          [
            "Khi nào trường nhận hồ sơ?",
            "When do you accept applications?",
            "[Thời gian nhận hồ sơ trong năm.]",
            "[When applications open.]",
          ],
          [
            "Cần chuẩn bị những giấy tờ gì?",
            "What documents are needed?",
            "[Danh sách giấy tờ.]",
            "[The list of documents.]",
          ],
          [
            "Trường có xe đưa đón không?",
            "Is there a school bus?",
            "[Tuyến xe và cách đăng ký.]",
            "[Routes and how to sign up.]",
          ],
        ]),
        form(
          "form",
          T("Đăng ký tư vấn", "Enquire"),
          T(
            "Để lại thông tin, phòng tuyển sinh sẽ gọi lại cho anh/chị.",
            "Leave your details and our admissions team will call you back.",
          ),
        ),
      ],
    },
    {
      slug: "doi-song",
      title: T("Đời sống học sinh", "Student life"),
      description: T(
        "Câu lạc bộ, thể thao, nghệ thuật và hoạt động cộng đồng.",
        "Clubs, sport, the arts and service.",
      ),
      blocks: [
        hero(
          "Đời sống học sinh",
          "Student life",
          "Mỗi ngày ở trường là một ngày đáng nhớ.",
          "Every school day is worth remembering.",
          [],
        ),
        cards("clubs", T("Hoạt động", "Activities"), [
          [
            "Câu lạc bộ",
            "Clubs",
            "[Các câu lạc bộ học thuật và sở thích.]",
            "[Academic and interest clubs.]",
            "",
          ],
          [
            "Thể thao",
            "Sport",
            "[Môn thể thao, đội tuyển, giải đấu.]",
            "[Sports, teams, tournaments.]",
            "",
          ],
          ["Nghệ thuật", "The arts", "[Âm nhạc, mỹ thuật, kịch.]", "[Music, art, drama.]", ""],
          [
            "Phục vụ cộng đồng",
            "Service",
            "[Các dự án vì cộng đồng.]",
            "[Community projects.]",
            "",
          ],
        ]),
        gallery("photos", T("Hình ảnh", "Photos"), 8),
        news("news", T("Tin hoạt động", "News from school")),
      ],
    },
    {
      slug: "lien-he",
      title: T("Liên hệ", "Contact"),
      description: T(
        "Địa chỉ, số điện thoại và giờ làm việc.",
        "Address, phone and opening hours.",
      ),
      blocks: [
        heading("h", "Liên hệ với chúng tôi", "Get in touch"),
        contact("contact"),
        form(
          "form",
          T("Gửi câu hỏi", "Send us a question"),
          T("Nhà trường trả lời trong 1–2 ngày làm việc.", "We reply within 1–2 working days."),
        ),
      ],
    },
  ],
  menu: [
    mega(
      "Giới thiệu",
      "About",
      [
        col("Về trường", "Our school", [
          L("Thư ngỏ Hiệu trưởng", "Welcome", "page:gioi-thieu"),
          L("Sứ mệnh và giá trị", "Mission and values", "page:gioi-thieu"),
          L("Đội ngũ", "Our teachers", "page:gioi-thieu"),
        ]),
        col("Kết nối", "Connect", [
          L("Tin tức", "News", "news:"),
          L("Sự kiện", "Events", "events:"),
          L("Liên hệ", "Contact", "page:lien-he"),
        ]),
      ],
      visitCard("page:tuyen-sinh"),
    ),
    mega(
      "Học thuật",
      "Academics",
      [
        col("Cấp học", "Stages", [
          L("Mầm non", "Early years", "page:hoc-thuat"),
          L("Tiểu học", "Primary", "page:hoc-thuat"),
          L("Trung học cơ sở", "Middle school", "page:hoc-thuat"),
          L("Trung học phổ thông", "High school", "page:hoc-thuat"),
        ]),
        col("Học tập", "Learning", [
          L("Cách chúng tôi dạy", "How we teach", "page:hoc-thuat"),
          L("Thư viện", "Library", "page:hoc-thuat"),
        ]),
      ],
      { kind: "news" },
    ),
    mega(
      "Tuyển sinh",
      "Admissions",
      [
        col("Bắt đầu", "Start here", [
          L("Quy trình nhập học", "How to apply", "page:tuyen-sinh"),
          L("Học phí và học bổng", "Fees and scholarships", "page:tuyen-sinh"),
        ]),
        col("Gặp chúng tôi", "Meet us", [
          L("Đăng ký tư vấn", "Enquire", "page:tuyen-sinh"),
          L("Ngày hội tham quan", "Open days", "events:"),
        ]),
      ],
      { kind: "event" },
    ),
    mega(
      "Đời sống",
      "Student life",
      [
        col("Hoạt động", "Activities", [
          L("Câu lạc bộ", "Clubs", "page:doi-song"),
          L("Thể thao", "Sport", "page:doi-song"),
          L("Nghệ thuật", "The arts", "page:doi-song"),
        ]),
        col("Cộng đồng", "Community", [
          L("Phục vụ cộng đồng", "Service", "page:doi-song"),
          L("Tin hoạt động", "News", "news:"),
        ]),
      ],
      { kind: "news" },
    ),
  ],
  menuCta: null,
  ctaBar: bar(enquire("page:tuyen-sinh"), apply("page:tuyen-sinh"), visit("page:lien-he")),
};

// ── 2. international IB school ─────────────────────────────────────────────────────────────
const ib: SiteTemplate = {
  key: "ib-international",
  name: T("Trường quốc tế IB", "International IB school"),
  audience: T(
    "Trường dạy chương trình IB (PYP, MYP, DP)",
    "Schools teaching the IB programmes (PYP, MYP, DP)",
  ),
  note: T(
    "6 trang: Trang chủ, Về trường, Chương trình IB, Tuyển sinh, Cộng đồng, Liên hệ. Mega menu theo chương trình, header tối, tiêu đề có chân.",
    "6 pages: Home, Our school, The IB programmes, Admissions, Community, Contact. A mega menu by programme, dark header, serif headings.",
  ),
  preset: "academic",
  pages: [
    {
      slug: "trang-chu",
      title: T("Trang chủ", "Home"),
      description: T(
        "[Tên trường] — trường quốc tế IB tại [thành phố].",
        "[School name] — an IB World School in [city].",
      ),
      blocks: [
        hero(
          "Học để hiểu, học để hành động",
          "Inquire, understand, act",
          "Chương trình IB liên cấp, nơi học sinh đặt câu hỏi và tạo ra thay đổi.",
          "An IB continuum where students ask questions and make a difference.",
          [
            L("Tham quan trường", "Visit us", "page:tuyen-sinh"),
            L("Chương trình IB", "The IB programmes", "page:chuong-trinh-ib"),
          ],
          "center",
        ),
        cards(
          "programmes",
          T("Ba chương trình, một hành trình", "Three programmes, one journey"),
          [
            [
              "Tiểu học (PYP)",
              "Primary Years (PYP)",
              "[Độ tuổi]: học qua tìm tòi, các chủ đề liên môn.",
              "[Ages]: inquiry and transdisciplinary themes.",
              "page:chuong-trinh-ib",
            ],
            [
              "Trung học cơ sở (MYP)",
              "Middle Years (MYP)",
              "[Độ tuổi]: kết nối các môn học với thế giới thực.",
              "[Ages]: connecting subjects with the real world.",
              "page:chuong-trinh-ib",
            ],
            [
              "Tú tài (DP)",
              "Diploma (DP)",
              "[Độ tuổi]: chương trình dự bị đại học được công nhận rộng rãi.",
              "[Ages]: a widely recognised pre-university programme.",
              "page:chuong-trinh-ib",
            ],
          ],
          "light",
        ),
        stats("stats", E, [
          ["[30+]", "quốc tịch", "nationalities"],
          ["[600+]", "học sinh", "students"],
          ["[34]", "điểm IB trung bình", "average IB score"],
          ["[100%]", "vào đại học", "university placement"],
        ]),
        imageText(
          "learner",
          "left",
          T("Học sinh IB là người…", "IB learners are…"),
          T(
            "ham tìm hiểu · hiểu biết · biết suy nghĩ · biết giao tiếp · có nguyên tắc · cởi mở · biết quan tâm · dám thử thách · cân bằng · biết suy ngẫm",
            "inquirers · knowledgeable · thinkers · communicators · principled · open-minded · caring · risk-takers · balanced · reflective",
          ),
          L("Về trường", "Our school", "page:ve-truong"),
        ),
        news("news", T("Tin tức", "News")),
        events("events", T("Sự kiện", "Events")),
        voices("voices", T("Cảm nhận của gia đình", "From our families")),
        ctaBand(
          "cta",
          T("Bắt đầu hành trình IB", "Start your IB journey"),
          T(
            "Gặp đội ngũ tuyển sinh và tham quan trường.",
            "Meet our admissions team and tour the school.",
          ),
          L("Đăng ký tham quan", "Book a tour", "page:tuyen-sinh"),
        ),
      ],
    },
    {
      slug: "ve-truong",
      title: T("Về trường", "Our school"),
      description: T("Sứ mệnh, lãnh đạo và khuôn viên.", "Mission, leadership and campus."),
      blocks: [
        hero(
          "Về trường",
          "Our school",
          "[Năm thành lập, sứ mệnh trong một câu.]",
          "[Year founded and mission in one sentence.]",
          [],
        ),
        text(
          "mission",
          "**Sứ mệnh.** [Sứ mệnh của trường.]\n\n**Công nhận.** [Trường là IB World School từ năm …; các tổ chức kiểm định.]",
          "**Mission.** [The school's mission.]\n\n**Accreditation.** [IB World School since …; accrediting bodies.]",
        ),
        columns(
          "leaders",
          T("Ban lãnh đạo", "Leadership"),
          [
            ["[Họ tên]", "[Name]", "Hiệu trưởng", "Head of School"],
            ["[Họ tên]", "[Name]", "Hiệu phó học thuật", "Deputy Head, Academics"],
            ["[Họ tên]", "[Name]", "Điều phối IB", "IB Coordinator"],
          ],
          "light",
        ),
        gallery("campus", T("Khuôn viên", "Campus"), 6),
      ],
    },
    {
      slug: "chuong-trinh-ib",
      title: T("Chương trình IB", "The IB programmes"),
      description: T("PYP, MYP và DP tại [Tên trường].", "The PYP, MYP and DP at [School name]."),
      blocks: [
        hero(
          "Chương trình IB",
          "The IB programmes",
          "Một khung học liên tục từ [3] đến [18] tuổi.",
          "One continuous framework from age [3] to [18].",
          [L("Đăng ký tư vấn", "Enquire", "page:tuyen-sinh")],
        ),
        imageText(
          "pyp",
          "right",
          T("Tiểu học — PYP", "Primary Years — PYP"),
          T(
            "[Cách trường dạy PYP: chủ đề tìm tòi, ngôn ngữ, triển lãm cuối cấp.]",
            "[How the school teaches the PYP: units of inquiry, languages, the Exhibition.]",
          ),
          null,
        ),
        imageText(
          "myp",
          "left",
          T("Trung học cơ sở — MYP", "Middle Years — MYP"),
          T(
            "[Các nhóm môn, dự án cộng đồng và dự án cá nhân.]",
            "[Subject groups, the Community and Personal Projects.]",
          ),
          null,
        ),
        imageText(
          "dp",
          "right",
          T("Tú tài — DP", "Diploma — DP"),
          T(
            "[Sáu nhóm môn, TOK, Extended Essay, CAS; tư vấn đại học.]",
            "[Six subject groups, TOK, the Extended Essay, CAS; university guidance.]",
          ),
          null,
        ),
        faq("faq", [
          [
            "Học sinh từ chương trình khác có chuyển sang IB được không?",
            "Can students join from another curriculum?",
            "[Cách trường hỗ trợ học sinh chuyển chương trình.]",
            "[How the school helps students who join from other curricula.]",
          ],
          [
            "Bằng IB được các trường đại học công nhận thế nào?",
            "How do universities see the IB Diploma?",
            "[Ví dụ các trường học sinh đã đỗ.]",
            "[Examples of where graduates have gone.]",
          ],
        ]),
      ],
    },
    {
      slug: "tuyen-sinh",
      title: T("Tuyển sinh", "Admissions"),
      description: T("Quy trình nhập học và đăng ký tham quan.", "How to apply and book a tour."),
      blocks: [
        hero(
          "Tuyển sinh",
          "Admissions",
          "Nhận hồ sơ quanh năm khi lớp còn chỗ.",
          "We welcome applications all year when places are available.",
          [L("Gửi yêu cầu", "Enquire", "#form")],
        ),
        columns(
          "steps",
          T("Quy trình", "How to apply"),
          [
            [
              "1. Liên hệ",
              "1. Enquire",
              "Gửi yêu cầu hoặc đặt lịch tham quan.",
              "Send an enquiry or book a tour.",
            ],
            [
              "2. Nộp hồ sơ",
              "2. Apply",
              "Học bạ hai năm gần nhất và thư giới thiệu.",
              "School reports from the last two years and a reference.",
            ],
            [
              "3. Đánh giá",
              "3. Assessment",
              "Bài đánh giá và buổi gặp phụ huynh, học sinh.",
              "An assessment and a family interview.",
            ],
            [
              "4. Nhập học",
              "4. Enrol",
              "Nhận thư mời và hoàn tất nhập học.",
              "Receive your offer and complete enrolment.",
            ],
          ],
          "light",
        ),
        {
          id: "fees",
          kind: "callout",
          tone: "info",
          title: T("Học phí", "Fees"),
          text: T(
            "[Biểu phí theo chương trình, hoặc mời phụ huynh liên hệ để nhận biểu phí.]",
            "[Fees by programme, or ask families to contact us for the schedule.]",
          ),
        },
        events("events", T("Ngày hội tham quan", "Open days")),
        form(
          "form",
          T("Gửi yêu cầu tuyển sinh", "Admissions enquiry"),
          T(
            "Đội ngũ tuyển sinh sẽ liên hệ trong 1–2 ngày làm việc.",
            "Our admissions team will reply within 1–2 working days.",
          ),
        ),
      ],
    },
    {
      slug: "cong-dong",
      title: T("Cộng đồng", "Community"),
      description: T(
        "CAS, hoạt động ngoại khoá và phụ huynh.",
        "CAS, co-curricular activities and parents.",
      ),
      blocks: [
        hero(
          "Cộng đồng",
          "Community",
          "Học sinh, gia đình và thầy cô cùng xây dựng trường.",
          "Students, families and staff build the school together.",
          [],
        ),
        cards("community", E, [
          [
            "Hoạt động ngoại khoá",
            "Co-curricular activities",
            "[Câu lạc bộ, thể thao, nghệ thuật.]",
            "[Clubs, sport, the arts.]",
            "",
          ],
          [
            "Sáng tạo · Hoạt động · Phục vụ",
            "Creativity · Activity · Service",
            "[Các dự án CAS tiêu biểu.]",
            "[Highlights from CAS projects.]",
            "",
          ],
          [
            "Hội phụ huynh",
            "Parent association",
            "[Cách phụ huynh tham gia.]",
            "[How parents get involved.]",
            "",
          ],
        ]),
        gallery("photos", T("Khoảnh khắc", "Moments"), 8),
        news("news", T("Tin cộng đồng", "Community news")),
      ],
    },
    {
      slug: "lien-he",
      title: T("Liên hệ", "Contact"),
      description: T("Địa chỉ và cách liên hệ.", "Address and how to reach us."),
      blocks: [heading("h", "Liên hệ", "Contact"), contact("contact")],
    },
  ],
  menu: [
    mega(
      "Về trường",
      "Our school",
      [
        col("Giới thiệu", "About", [
          L("Sứ mệnh", "Mission", "page:ve-truong"),
          L("Ban lãnh đạo", "Leadership", "page:ve-truong"),
          L("Khuôn viên", "Campus", "page:ve-truong"),
        ]),
        col("Tin tức", "News", [L("Tin tức", "News", "news:"), L("Sự kiện", "Events", "events:")]),
      ],
      visitCard("page:tuyen-sinh"),
    ),
    mega(
      "Chương trình IB",
      "Learning",
      [
        col("Chương trình", "Programmes", [
          L("Tiểu học — PYP", "Primary Years — PYP", "page:chuong-trinh-ib"),
          L("Trung học cơ sở — MYP", "Middle Years — MYP", "page:chuong-trinh-ib"),
          L("Tú tài — DP", "Diploma — DP", "page:chuong-trinh-ib"),
        ]),
        col("Hỏi đáp", "Questions", [
          L("Chuyển sang IB", "Joining the IB", "page:chuong-trinh-ib"),
          L("Đại học", "University", "page:chuong-trinh-ib"),
        ]),
      ],
      { kind: "news" },
    ),
    mega(
      "Tuyển sinh",
      "Admissions",
      [
        col("Nhập học", "Apply", [
          L("Quy trình", "How to apply", "page:tuyen-sinh"),
          L("Học phí", "Fees", "page:tuyen-sinh"),
        ]),
        col("Gặp chúng tôi", "Meet us", [
          L("Ngày hội tham quan", "Open days", "events:"),
          L("Gửi yêu cầu", "Enquire", "page:tuyen-sinh"),
        ]),
      ],
      { kind: "event" },
    ),
    mega(
      "Cộng đồng",
      "Community",
      [
        col("Học sinh", "Students", [
          L("Hoạt động ngoại khoá", "Activities", "page:cong-dong"),
          L("CAS", "CAS", "page:cong-dong"),
        ]),
        col("Gia đình", "Families", [
          L("Hội phụ huynh", "Parent association", "page:cong-dong"),
          L("Liên hệ", "Contact", "page:lien-he"),
        ]),
      ],
      { kind: "news" },
    ),
  ],
  menuCta: null,
  ctaBar: bar(enquire("page:tuyen-sinh"), apply("page:tuyen-sinh"), visit("page:lien-he")),
};

// ── 3. language centre ────────────────────────────────────────────────────────────────────
const centre: SiteTemplate = {
  key: "language-centre",
  name: T("Trung tâm ngoại ngữ", "Language centre"),
  audience: T(
    "Trung tâm tiếng Anh, luyện thi, ngoại ngữ cho trẻ em và người lớn",
    "English and exam-preparation centres for children and adults",
  ),
  note: T(
    "5 trang: Trang chủ, Khoá học (tự lấy danh mục khoá học), Giáo viên, Học thử, Liên hệ. Menu gọn, nút học thử nổi bật.",
    "5 pages: Home, Courses (your live course catalogue), Teachers, Free trial, Contact. A short menu with a prominent trial button.",
  ),
  preset: "fresh",
  pages: [
    {
      slug: "trang-chu",
      title: T("Trang chủ", "Home"),
      description: T(
        "[Tên trung tâm] — tiếng Anh cho trẻ em và người lớn tại [thành phố].",
        "[Centre name] — English for children and adults in [city].",
      ),
      blocks: [
        hero(
          "Tự tin nói tiếng Anh sau [3] tháng",
          "Speak English with confidence in [3] months",
          "Lớp nhỏ, giáo viên tận tâm, lộ trình rõ ràng cho từng trình độ.",
          "Small classes, caring teachers and a clear path for every level.",
          [
            L("Học thử miễn phí", "Free trial class", "page:hoc-thu"),
            L("Xem khoá học", "Our courses", "page:khoa-hoc"),
          ],
        ),
        columns("why", T("Học ở đây khác gì?", "What makes us different"), [
          [
            "Lớp tối đa [12] học viên",
            "Up to [12] per class",
            "Ai cũng được nói, được sửa lỗi trong mỗi buổi.",
            "Everyone speaks and gets feedback every lesson.",
          ],
          [
            "Kiểm tra đầu vào miễn phí",
            "Free placement test",
            "Xếp đúng lớp ngay từ đầu.",
            "Start in the right class from day one.",
          ],
          [
            "Theo dõi tiến bộ",
            "Progress you can see",
            "Phụ huynh nhận báo cáo sau mỗi buổi học.",
            "Parents get a report after every class.",
          ],
        ]),
        {
          id: "courses",
          kind: "courses",
          title: T("Khoá học nổi bật", "Popular courses"),
          max: 6,
          bg: "light",
        },
        stats("stats", E, [
          ["[5.000+]", "học viên", "learners"],
          ["[40+]", "giáo viên", "teachers"],
          ["[7.0]", "IELTS trung bình", "average IELTS"],
        ]),
        voices("voices", T("Học viên nói gì", "What learners say")),
        ctaBand(
          "cta",
          T("Học thử một buổi miễn phí", "Try a class for free"),
          T(
            "Kiểm tra trình độ và học cùng lớp thật.",
            "Take the placement test and join a real class.",
          ),
          L("Đăng ký học thử", "Book a trial", "page:hoc-thu"),
        ),
      ],
    },
    {
      slug: "khoa-hoc",
      title: T("Khoá học", "Courses"),
      description: T("Các khoá học đang mở.", "Courses open now."),
      blocks: [
        hero(
          "Khoá học",
          "Courses",
          "Chọn khoá theo độ tuổi và mục tiêu.",
          "Choose by age and goal.",
          [L("Tư vấn chọn khoá", "Help me choose", "page:hoc-thu")],
        ),
        { id: "courses", kind: "courses", title: E, max: 12 },
        faq("faq", [
          [
            "Con tôi [6] tuổi nên học khoá nào?",
            "Which course for a [6]-year-old?",
            "[Gợi ý khoá theo độ tuổi.]",
            "[Suggestions by age.]",
          ],
          [
            "Có học bù khi nghỉ không?",
            "Can a missed class be made up?",
            "[Quy định học bù của trung tâm.]",
            "[The centre's make-up policy.]",
          ],
        ]),
      ],
    },
    {
      slug: "giao-vien",
      title: T("Giáo viên", "Teachers"),
      description: T("Đội ngũ giáo viên của trung tâm.", "Meet our teachers."),
      blocks: [
        hero(
          "Đội ngũ giáo viên",
          "Our teachers",
          "Giáo viên Việt Nam và bản ngữ, có chứng chỉ giảng dạy.",
          "Vietnamese and native-speaker teachers with teaching qualifications.",
          [],
        ),
        cards("teachers", E, [
          [
            "[Họ tên]",
            "[Name]",
            "[Chứng chỉ, số năm kinh nghiệm.]",
            "[Qualifications, years of experience.]",
            "",
          ],
          [
            "[Họ tên]",
            "[Name]",
            "[Chứng chỉ, số năm kinh nghiệm.]",
            "[Qualifications, years of experience.]",
            "",
          ],
          [
            "[Họ tên]",
            "[Name]",
            "[Chứng chỉ, số năm kinh nghiệm.]",
            "[Qualifications, years of experience.]",
            "",
          ],
        ]),
      ],
    },
    {
      slug: "hoc-thu",
      title: T("Học thử miễn phí", "Free trial"),
      description: T(
        "Đăng ký kiểm tra trình độ và học thử.",
        "Book a placement test and a trial class.",
      ),
      blocks: [
        hero(
          "Học thử miễn phí",
          "Free trial class",
          "Kiểm tra trình độ 30 phút và học thử một buổi.",
          "A 30-minute placement test and one trial class.",
          [],
          "center",
        ),
        form(
          "form",
          T("Đăng ký học thử", "Book a trial"),
          T("Trung tâm sẽ gọi để xếp lịch phù hợp.", "We will call you to find a time."),
        ),
        events("events", T("Lịch khai giảng và hội thảo", "Start dates and workshops")),
      ],
    },
    {
      slug: "lien-he",
      title: T("Liên hệ", "Contact"),
      description: T("Địa chỉ các cơ sở và giờ làm việc.", "Our centres and opening hours."),
      blocks: [heading("h", "Liên hệ", "Contact"), contact("contact")],
    },
  ],
  menu: [
    dropdown("Khoá học", "Courses", "page:khoa-hoc", [
      L("Tất cả khoá học", "All courses", "page:khoa-hoc"),
      L("Học thử miễn phí", "Free trial", "page:hoc-thu"),
    ]),
    dropdown("Giáo viên", "Teachers", "page:giao-vien", []),
    mega(
      "Tin tức & sự kiện",
      "News & events",
      [
        col("Cập nhật", "Updates", [
          L("Tin tức", "News", "news:"),
          L("Lịch khai giảng", "Start dates", "events:"),
        ]),
        col("Hỗ trợ", "Help", [
          L("Câu hỏi thường gặp", "FAQ", "page:khoa-hoc"),
          L("Liên hệ", "Contact", "page:lien-he"),
        ]),
      ],
      { kind: "event" },
    ),
    dropdown("Liên hệ", "Contact", "page:lien-he", []),
  ],
  menuCta: L("Học thử miễn phí", "Free trial", "page:hoc-thu"),
  ctaBar: bar(
    enquire("page:hoc-thu"),
    { ...L("Học thử", "Trial", "page:hoc-thu"), icon: "calendar" },
    { ...L("Liên hệ", "Contact", "page:lien-he"), icon: "call" },
  ),
};

// ── 4. preschool ──────────────────────────────────────────────────────────────────────────
const preschool: SiteTemplate = {
  key: "preschool",
  name: T("Trường mầm non", "Preschool"),
  audience: T("Trường mầm non, nhà trẻ", "Preschools and kindergartens"),
  note: T(
    "5 trang: Trang chủ, Chương trình, Một ngày của bé, Tuyển sinh, Liên hệ. Giao diện vui tươi, góc tròn, chữ bo tròn.",
    "5 pages: Home, Programme, A day at school, Admissions, Contact. A playful look with round corners and rounded type.",
  ),
  preset: "playful",
  pages: [
    {
      slug: "trang-chu",
      title: T("Trang chủ", "Home"),
      description: T(
        "[Tên trường] — trường mầm non tại [thành phố].",
        "[School name] — a preschool in [city].",
      ),
      blocks: [
        hero(
          "Nơi bé vui mỗi ngày đến trường",
          "Where every day is a happy school day",
          "Học qua chơi, ăn ngon, ngủ đủ và được yêu thương.",
          "Learning through play, good food, good rest and lots of care.",
          [
            L("Đặt lịch tham quan", "Book a visit", "page:tuyen-sinh"),
            L("Một ngày của bé", "A day at school", "page:mot-ngay"),
          ],
        ),
        columns(
          "care",
          T("Điều ba mẹ yên tâm", "Why parents feel at ease"),
          [
            [
              "An toàn",
              "Safe",
              "Camera, đưa đón có xác nhận, phòng học sạch thoáng.",
              "Cameras, checked pick-up, clean and airy rooms.",
            ],
            [
              "Dinh dưỡng",
              "Nutrition",
              "Thực đơn theo tuần do chuyên gia dinh dưỡng xây dựng.",
              "Weekly menus planned with a nutritionist.",
            ],
            [
              "Gắn kết",
              "Connected",
              "Ba mẹ nhận ảnh và nhận xét của cô mỗi ngày.",
              "Parents get photos and notes from the teacher every day.",
            ],
          ],
          "light",
        ),
        cards("classes", T("Các lớp", "Our classes"), [
          ["Nhà trẻ", "Toddlers", "[18–36] tháng", "[18–36] months", "page:chuong-trinh"],
          ["Mầm", "Nursery", "[3–4] tuổi", "Age [3–4]", "page:chuong-trinh"],
          ["Chồi", "Pre-K", "[4–5] tuổi", "Age [4–5]", "page:chuong-trinh"],
          ["Lá", "Kindergarten", "[5–6] tuổi", "Age [5–6]", "page:chuong-trinh"],
        ]),
        gallery("photos", T("Khoảnh khắc của bé", "Little moments"), 6),
        voices("voices", T("Ba mẹ chia sẻ", "From our parents")),
        ctaBand(
          "cta",
          T("Ghé thăm lớp học", "Come and see our classes"),
          T(
            "Bé được chơi thử cùng các bạn trong buổi tham quan.",
            "Your child can join a play session during the visit.",
          ),
          L("Đặt lịch", "Book a visit", "page:tuyen-sinh"),
        ),
      ],
    },
    {
      slug: "chuong-trinh",
      title: T("Chương trình", "Programme"),
      description: T(
        "Chương trình học và các lớp theo độ tuổi.",
        "Our programme and classes by age.",
      ),
      blocks: [
        hero(
          "Chương trình học",
          "Our programme",
          "[Phương pháp: Montessori / Reggio / học qua chơi… — mô tả ngắn.]",
          "[Approach: Montessori / Reggio / play-based… — in a sentence.]",
          [],
        ),
        columns("areas", T("Bé phát triển toàn diện", "Growing in every way"), [
          [
            "Ngôn ngữ",
            "Language",
            "Tiếng Việt và tiếng Anh qua bài hát, truyện, trò chơi.",
            "Vietnamese and English through songs, stories and games.",
          ],
          [
            "Vận động",
            "Movement",
            "Vận động thô và tinh mỗi ngày, trong nhà và ngoài trời.",
            "Active play every day, indoors and out.",
          ],
          [
            "Cảm xúc – xã hội",
            "Feelings and friends",
            "Bé học chia sẻ, chờ lượt và gọi tên cảm xúc.",
            "Children learn to share, take turns and name their feelings.",
          ],
          [
            "Khám phá",
            "Discovery",
            "Khoa học, nghệ thuật và thiên nhiên.",
            "Science, art and nature.",
          ],
        ]),
        faq("faq", [
          [
            "Bé chưa biết nói tiếng Anh có sao không?",
            "My child has no English yet — is that fine?",
            "[Cách cô giúp bé làm quen.]",
            "[How teachers help children settle in.]",
          ],
          [
            "Lớp có bao nhiêu bé và mấy cô?",
            "How many children and teachers per class?",
            "[Sĩ số và số cô mỗi lớp.]",
            "[Class size and adults per class.]",
          ],
        ]),
      ],
    },
    {
      slug: "mot-ngay",
      title: T("Một ngày của bé", "A day at school"),
      description: T("Lịch sinh hoạt một ngày ở trường.", "What a day at school looks like."),
      blocks: [
        hero(
          "Một ngày của bé",
          "A day at school",
          "Nhịp sinh hoạt đều đặn giúp bé an tâm.",
          "A steady rhythm helps children feel secure.",
          [],
          "center",
        ),
        text(
          "day",
          "- **7:00 – 8:00** Đón bé, ăn sáng\n- **8:00 – 9:30** Hoạt động học\n- **9:30 – 10:30** Chơi ngoài trời\n- **10:30 – 11:15** Ăn trưa\n- **11:30 – 14:00** Ngủ trưa\n- **14:30 – 15:30** Tiếng Anh, năng khiếu\n- **16:00 – 17:30** Ăn xế, trả bé\n\n[Sửa theo lịch thật của trường.]",
          "- **7:00 – 8:00** Arrival and breakfast\n- **8:00 – 9:30** Learning time\n- **9:30 – 10:30** Outdoor play\n- **10:30 – 11:15** Lunch\n- **11:30 – 14:00** Nap\n- **14:30 – 15:30** English and activities\n- **16:00 – 17:30** Snack and home time\n\n[Change to the school's real timetable.]",
          "center",
        ),
        imageText(
          "menu",
          "right",
          T("Thực đơn tuần này", "This week's menu"),
          T("[Thực đơn hoặc link tải thực đơn tuần.]", "[The menu, or a link to download it.]"),
          null,
        ),
      ],
    },
    {
      slug: "tuyen-sinh",
      title: T("Tuyển sinh", "Admissions"),
      description: T("Nhận bé và đặt lịch tham quan.", "Enrolment and visits."),
      blocks: [
        hero(
          "Tuyển sinh",
          "Admissions",
          "Nhận bé quanh năm khi lớp còn chỗ.",
          "We welcome children all year when places are free.",
          [L("Đặt lịch tham quan", "Book a visit", "#form")],
        ),
        {
          id: "fees",
          kind: "callout",
          tone: "tip",
          title: T("Học phí", "Fees"),
          text: T(
            "[Học phí theo tháng, tiền ăn, các khoản một lần — hoặc mời ba mẹ liên hệ.]",
            "[Monthly fees, meals and one-off costs — or ask parents to contact us.]",
          ),
        },
        form(
          "form",
          T("Đặt lịch tham quan", "Book a visit"),
          T(
            "Cô sẽ gọi để hẹn ngày giờ phù hợp với ba mẹ.",
            "We will call to find a time that suits you.",
          ),
        ),
      ],
    },
    {
      slug: "lien-he",
      title: T("Liên hệ", "Contact"),
      description: T("Địa chỉ và số điện thoại.", "Address and phone."),
      blocks: [heading("h", "Liên hệ", "Contact"), contact("contact")],
    },
  ],
  menu: [
    dropdown("Giới thiệu", "About", "page:chuong-trinh", [
      L("Chương trình", "Programme", "page:chuong-trinh"),
      L("Một ngày của bé", "A day at school", "page:mot-ngay"),
    ]),
    mega(
      "Lớp học",
      "Classes",
      [
        col("Theo độ tuổi", "By age", [
          L("Nhà trẻ", "Toddlers", "page:chuong-trinh"),
          L("Mầm", "Nursery", "page:chuong-trinh"),
          L("Chồi", "Pre-K", "page:chuong-trinh"),
          L("Lá", "Kindergarten", "page:chuong-trinh"),
        ]),
        col("Ở trường", "At school", [
          L("Một ngày của bé", "A day at school", "page:mot-ngay"),
          L("Thực đơn", "Menu", "page:mot-ngay"),
        ]),
      ],
      visitCard("page:tuyen-sinh"),
    ),
    dropdown("Tuyển sinh", "Admissions", "page:tuyen-sinh", []),
    dropdown("Tin tức", "News", "news:", [L("Sự kiện", "Events", "events:")]),
  ],
  menuCta: null,
  ctaBar: bar(enquire("page:tuyen-sinh"), visit("page:tuyen-sinh"), {
    ...L("Gọi cô", "Call us", "page:lien-he"),
    icon: "call",
  }),
};

// ── 5. IB continuum school (WS-10): the layout of a large international school's home page ───
const continuum: SiteTemplate = {
  key: "ib-continuum",
  name: T("Trường IB liên cấp", "IB continuum school"),
  audience: T(
    "Trường quốc tế lớn dạy đủ PYP, MYP, DP (có thể có nội trú)",
    "Large international schools teaching PYP, MYP and DP (boarding possible)",
  ),
  note: T(
    "Trang chủ nhiều phần: banner nhiều ảnh, 6 con số có biểu tượng, thư Hiệu trưởng, 3 chương trình, logo đại học chạy ngang, khoảnh khắc, kiểm định, tin tức, sự kiện, cảm nhận. Thanh hotline trên cùng, mega menu 6 mục, phong cách Quốc tế. Các trang khác như mẫu Trường quốc tế IB.",
    "A rich home page: a banner of several photos, 6 numbers with icons, the Head of School, 3 programmes, a running band of university logos, moments, accreditations, news, events, testimonials. A hotline bar on top, a 6-item mega menu, the International style. The other pages as in the International IB school template.",
  ),
  preset: "international",
  pages: [
    {
      slug: "trang-chu",
      title: T("Trang chủ", "Home"),
      description: T(
        "[Tên trường] — trường quốc tế IB liên cấp tại [thành phố].",
        "[School name] — an IB continuum school in [city].",
      ),
      blocks: [
        {
          ...(hero(
            "Con đường tới những trường đại học hàng đầu",
            "Your pathway to the world's top universities",
            "Chương trình IB liên cấp từ tiểu học đến tú tài, trong một ngôi trường.",
            "The IB continuum from primary to diploma, in one school.",
            [
              L("Đặt lịch tham quan", "Book a tour", "page:tuyen-sinh"),
              L("Chương trình IB", "The IB programmes", "page:chuong-trinh-ib"),
            ],
            "center",
          ) as Extract<SiteBlock, { kind: "hero" }>),
          slides: [
            {
              image: null,
              title: T("[Học bổng năm học mới]", "[Scholarships for the new school year]"),
              subtitle: T(
                "[Thời hạn và điều kiện: thay bằng thông báo của trường]",
                "[Dates and conditions: replace with the school's announcement]",
              ),
            },
            {
              image: null,
              title: T("[Ngày hội tham quan trường]", "[Open day]"),
              subtitle: T("[Ngày, giờ, địa điểm]", "[Date, time, place]"),
            },
          ],
        },
        statsIcons("stats", E, [
          ["[20+]", "năm thành lập", "years", "calendar"],
          ["[42]", "điểm IB cao nhất", "highest IB score", "award"],
          ["[100%]", "vào đại học", "university acceptance", "graduation"],
          ["[70+]", "hoạt động ngoại khoá", "co-curricular activities", "star"],
          ["[#1]", "trường nội trú PYP–DP", "boarding school, PYP to DP", "home"],
          ["[25]", "quốc tịch", "nationalities", "globe"],
        ]),
        imageText(
          "head",
          "right",
          T("Thư của Hiệu trưởng", "From the Head of School"),
          T(
            "[Vài dòng chào mừng của Hiệu trưởng: trường thành lập năm nào, điều trường tin tưởng, điều học sinh mang theo khi ra trường.]",
            "[A few words of welcome from the Head of School: when the school began, what it believes in, what students take with them.]",
          ),
          L("Đọc thêm", "Read more", "page:ve-truong"),
        ),
        cards(
          "programmes",
          T("Hành trình học tập IB", "The IB learning pathway"),
          [
            [
              "Tiểu học — PYP",
              "Primary Years — PYP",
              "[Lớp 1–5]: học qua tìm tòi, các chủ đề liên môn.",
              "[Grades 1–5]: inquiry and transdisciplinary themes.",
              "page:chuong-trinh-ib",
            ],
            [
              "Trung học cơ sở — MYP",
              "Middle Years — MYP",
              "[Lớp 6–10]: nối các môn học với thế giới thực.",
              "[Grades 6–10]: connecting subjects with the real world.",
              "page:chuong-trinh-ib",
            ],
            [
              "Tú tài — DP",
              "Diploma — DP",
              "[Lớp 11–12]: chương trình dự bị đại học được công nhận rộng rãi.",
              "[Grades 11–12]: a widely recognised pre-university programme.",
              "page:chuong-trinh-ib",
            ],
          ],
          "light",
        ),
        logos("universities", T("Học sinh được nhận vào", "University offers"), true),
        {
          ...(gallery("moments", T("Khoảnh khắc", "Moments"), 8) as Extract<
            SiteBlock,
            { kind: "gallery" }
          >),
          layout: "coverflow",
        },
        logos("accreditations", T("Kiểm định và công nhận", "Accreditations"), false, "light"),
        news("news", T("Tin tức", "News")),
        events("events", T("Sự kiện sắp tới", "Upcoming events")),
        voices("voices", T("Phụ huynh chia sẻ", "From our parents")),
        ctaBand(
          "cta",
          T(
            "Học sinh tốt nghiệp của trường được nhận vào các đại học uy tín trên thế giới",
            "Our graduates go on to respected universities around the world",
          ),
          T("Đến thăm trường và gặp thầy cô.", "Visit the school and meet the teachers."),
          L("Đặt lịch tham quan", "Book a tour", "page:tuyen-sinh"),
        ),
      ],
    },
    ...ib.pages.slice(1),
  ],
  menu: [
    mega(
      "Giới thiệu",
      "Overview",
      [
        col("Về trường", "About", [
          L("Chào mừng", "Welcome", "page:ve-truong"),
          L("Thư Hiệu trưởng", "Head of School", "page:ve-truong"),
          L("Tầm nhìn, sứ mệnh", "Vision and mission", "page:ve-truong"),
        ]),
        col("Nhà trường", "The school", [
          L("Kiểm định", "Accreditations", "page:ve-truong"),
          L("Cơ sở vật chất", "Facilities", "page:ve-truong"),
        ]),
      ],
      visitCard("page:tuyen-sinh"),
    ),
    mega(
      "Tuyển sinh",
      "Admissions",
      [
        col("Nhập học", "Apply", [
          L("Quy trình tuyển sinh", "Admissions process", "page:tuyen-sinh"),
          L("Học phí", "Tuition and fees", "page:tuyen-sinh"),
        ]),
        col("Gặp chúng tôi", "Meet us", [
          L("Phụ huynh chia sẻ", "Parent testimonials", "page:tuyen-sinh"),
          L("Ngày hội tham quan", "Open days", "events:"),
        ]),
      ],
      { kind: "event" },
    ),
    mega(
      "Chương trình",
      "Programmes",
      [
        col("IB", "IB", [
          L("Tiểu học — PYP", "Primary Years — PYP", "page:chuong-trinh-ib"),
          L("Trung học cơ sở — MYP", "Middle Years — MYP", "page:chuong-trinh-ib"),
          L("Tú tài — DP", "Diploma — DP", "page:chuong-trinh-ib"),
        ]),
        col("Đồng hành", "Support", [
          L("Định hướng đại học", "University pathways", "page:chuong-trinh-ib"),
          L("Hỗ trợ học sinh", "Student support", "page:chuong-trinh-ib"),
          L("Hoạt động ngoại khoá", "Co-curricular activities", "page:cong-dong"),
        ]),
      ],
      { kind: "news" },
    ),
    dropdown("Đời sống học sinh", "Student life", "page:cong-dong", [
      L("Nội trú", "Boarding", "page:cong-dong"),
      L("Bán trú, xe đưa đón", "Meals and transport", "page:cong-dong"),
      L("Bảo vệ trẻ em", "Child protection", "page:cong-dong"),
    ]),
    dropdown("Cộng đồng", "Community", "page:cong-dong", [
      L("Ban lãnh đạo", "Leadership", "page:ve-truong"),
      L("Giáo viên", "Faculty", "page:ve-truong"),
      L("Cựu học sinh", "Alumni", "page:cong-dong"),
    ]),
    dropdown("Tin tức", "News", "news:", [
      L("Sự kiện", "Events", "events:"),
      L("Liên hệ", "Contact", "page:lien-he"),
    ]),
  ],
  // the hotline bar carries Enquire: the header keeps its room for 6 menu items
  menuCta: null,
  ctaBar: bar(
    visit("page:tuyen-sinh"),
    { ...L("Chương trình", "Programmes", "page:chuong-trinh-ib"), icon: "apply" },
    { ...L("Học phí", "Fees", "page:tuyen-sinh"), icon: "calendar" },
  ),
  footerColumns: [
    {
      title: T("Thông tin", "Information"),
      links: [
        L("Tin tức", "News", "news:"),
        L("Sự kiện", "Events", "events:"),
        L("Tuyển sinh", "Admissions", "page:tuyen-sinh"),
      ],
    },
    {
      title: T("Đời sống học sinh", "Student life"),
      links: [
        L("Nội trú", "Boarding", "page:cong-dong"),
        L("Hoạt động ngoại khoá", "Co-curricular activities", "page:cong-dong"),
      ],
    },
    {
      title: T("Cộng đồng", "Community"),
      links: [
        L("Ban lãnh đạo", "Leadership", "page:ve-truong"),
        L("Cựu học sinh", "Alumni", "page:cong-dong"),
      ],
    },
    {
      title: T("Liên kết nhanh", "Quick links"),
      links: [
        L("Chương trình IB", "IB programmes", "page:chuong-trinh-ib"),
        L("Liên hệ", "Contact", "page:lien-he"),
      ],
    },
  ],
  topBar: {
    text: T("Hotline tư vấn tuyển sinh", "Admissions hotline"),
    phone: "",
    links: [
      L("Đăng ký tư vấn", "Enquire", "page:tuyen-sinh"),
      L("Đặt lịch tham quan", "Book a tour", "page:tuyen-sinh"),
    ],
  },
};

export const SITE_TEMPLATES: SiteTemplate[] = [k12, ib, continuum, centre, preschool];
