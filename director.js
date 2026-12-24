// Lesson director: the app decides the demo, board and movement; the AI only voices each step.
const S = (title, lines, type, gesture, say, extra = []) => ({ title, lines, type, gesture, say, extra });
const LESSONS = {
  math_volume: [
    S('الحجم', ['شحال يهز الصندوق؟'], 'water_container', 'grab_show', 'شوف هاد الحوض. شحال تقدر تعمرو ما؟ واش تظن معنى الحجم؟'),
    S('نعمرو بالما', ['الحجم = المكان لي داخل'], 'water_container', 'explain', 'راني نعمر فيه. الما يدي المكان لي داخل، وهذا هو الحجم. كي نزيدو ما، واش يصرا؟', [['transform_object', { waterFill: 0.85 }]]),
    S('الأبعاد', ['الطول', 'العرض', 'الارتفاع'], 'rectangular_prism', 'count', 'عندنا ثلاثة: الطول والعرض والارتفاع. وريني بصبعك وين الارتفاع؟', [['highlight_object', { show_measurements: true }]]),
    S('القانون', ['الحجم = الطول × العرض × الارتفاع', '3 × 2 × 2 = ؟'], 'rectangular_prism', 'draw_air', 'نضربو ثلاثة في زوج في زوج. شحال يطلع؟', [['highlight_object', { show_measurements: true }]])
  ],
  math_pyramid: [
    S('الهرم', ['شفتو في مصر؟'], 'pyramid', 'grab_show', 'شوف هاد الشكل. واش اسمو؟'),
    S('القاعدة', ['قاعدة مربعة', 'قمة وحدة'], 'pyramid', 'draw_air', 'التحت تاعو مربع والفوق نقطة وحدة. شحال من ضلع في المربع؟'),
    S('الأوجه', ['4 مثلثات + قاعدة'], 'pyramid', 'count', 'الجناب مثلثات. عدهم معايا، شحال من مثلث؟', [['transform_object', { explode: 0.35 }]])
  ],
  english_vocab: [
    S('Apple = تفاحة', ['apple'], 'apple', 'grab_show', 'هاذي تفاحة، بالإنجليزية apple. عاودها معايا؟'),
    S('Cat = قط', ['cat'], 'cat', 'ask', 'وهذا القط، cat. كيفاش يدير القط؟'),
    S('On = فوق', ['on the table'], 'table', 'explain', 'الطابلة اسمها table، وفوقها نقولو on. وين نحط التفاحة؟')
  ],
  physics_gravity: [
    S('الجاذبية', ['علاش الحوايج يطيحو؟'], 'apple', 'ask', 'إلا طلقت هاد التفاحة من يدي، وين تروح؟'),
    S('ثقيل وخفيف', ['شكون يوصل الأول؟'], null, 'compare_hands', 'كورة ثقيلة وكورة خفيفة. شكون تظن توصل الأولى؟', [['start_physics_demo', { mode: 'gravity_drop' }]])
  ],
  biology_heart: [
    S('القلب', ['مضخة الدم'], 'heart', 'grab_show', 'هذا القلب. حط يدك على صدرك، واش تحس؟'),
    S('الأقسام', ['4 غرف'], 'heart', 'count', 'القلب فيه أربع غرف. عدهم معايا، واش هو العدد؟', [['transform_object', { explode: 0.3 }]])
  ]
};

export function createDirector({ run, teacher, world, live, status }) {
  let step = -1, key = '', busy = false;
  async function next() {
    if (busy) return;
    busy = true;
    const sel = document.querySelector('#lessonSelect').value;
    if (sel !== key) { key = sel; step = -1; }
    const list = LESSONS[key] || LESSONS.math_volume;
    const s = list[++step % list.length];
    Array.from(world.objects.keys()).forEach(id => world.removeObject(id, true));
    const errors = [];
    const call = async (name, args) => { const r = await run(name, args); if (!r.ok) errors.push(`${name}: ${r.error}`); return r; };
    await call('write_on_board', { mode: 'write', title: s.title, lines: s.lines });
    let id;
    if (s.type) id = (await call('spawn_object', { type: s.type })).object_id;
    for (const [name, args] of s.extra) await call(name, { object_id: id, ...args });
    teacher.clearIK('both');
    teacher.setGesture(s.gesture);
    await call('change_teacher_animation', { gesture: s.gesture });
    const at = step;
    setTimeout(() => { if (at === step) run('point_at_object', { object_id: 'board' }); }, 4000);
    if (errors.length) status(errors.join(' | '));
    if (live.isConnected()) live.sendTextTurn(`قل للتلميذ بالدارجة الجزائرية هذا الكلام فقط، بحماس، ثم اسكت: «${s.say}»`);
    else status(`خطوة ${(step % list.length) + 1}: ${s.say}`);
    busy = false;
  }
  return { next };
}
