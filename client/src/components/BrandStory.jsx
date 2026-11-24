const story = [
  "I became a lover of clothing before I even knew it.",
  "Every kid has a stage where parents buy them graphic tees: Ben 10, Spiderman. It made me angry to see other kids wearing the same shirts as me. So I asked my parents to start buying plain tees, not knowing it would lead to the birth of Heavyweights.",
  "Anything I could write on, I wanted in my hands. I wrote on my tees, my pants, even my bed cover. I just wanted to feel connected to every piece of fabric I owned.",
  "Both my parents were entrepreneurs, so it was bound to happen to me too. My dad boxed in the early 2000s and had all the gym equipment. Out of boredom I started fiddling with the weights, convinced I was going to be as buff as him.",
  "In grade 8, in 2019, I started my baby, Heavyweights. The name was already in my mind. I sold most of my merchandise at school. It drove the teachers crazy, but my peers showed me mad love. I sold 150 units of the same hat, and some teachers supported me too. That's when I realised that if I told stories through clothing, I had an audience to listen.",
  "Now it's no longer just about adding a personal touch. I tell stories through garments: stories that motivate people to become the best versions of themselves and build something with their ideas, the same way I'm building my brand.",
  "My latest collection is called \"GO HEAVY OR GO HOME\". It tells creators that if you want to build something, you have to go all out, because without 100% investment you won't get the results you hope for. For this collection I used the best fabrics I could get my hands on, durable printing, and a lot of time in designing and making each piece.",
  "I hope you enjoy.",
];

export default function BrandStory() {
  return (
    <section className="bg-ink text-bone px-6 md:px-10 py-20">
      <div className="max-w-3xl mx-auto">
        <span className="text-rust font-semibold uppercase tracking-widest text-sm">Our Story</span>
        <h2 className="font-display text-4xl md:text-6xl leading-[0.95] mt-3 mb-10">
          GO HEAVY
          <br />
          OR GO HOME
        </h2>
        <div className="space-y-5 text-bone/85 leading-relaxed text-lg">
          {story.map((p, i) => <p key={i}>{p}</p>)}
        </div>
      </div>
    </section>
  );
}