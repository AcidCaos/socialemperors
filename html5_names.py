"""Nombres en español para el catálogo del cliente HTML5.

La configuración original solo trae los nombres en inglés. Se traducen los
elementos habituales; lo que no esté aquí conserva su nombre original.
"""
import re

NAMES = {
    'House': 'Casa', 'Mill': 'Molino', 'Pumpkin Crop': 'Campo de calabazas', 'Eggplant Field': 'Campo de berenjenas',
    'Farm Land': 'Granja', 'Sheep Ranch': 'Rancho de ovejas', 'Cow Ranch': 'Rancho de vacas', 'Gold Mine': 'Mina de oro',
    'Stone Mine': 'Mina de piedra', 'Tree': 'Árbol', 'Blacksmith': 'Herrería', 'Market': 'Mercado', 'Church': 'Iglesia',
    'University': 'Universidad', 'Town Hall': 'Ayuntamiento', 'Castle': 'Castillo', 'Tower': 'Torre', 'Wall': 'Muralla',
    'Wall Door': 'Puerta de muralla', 'Barracks': 'Cuartel', 'Archery': 'Arquería', 'Stables': 'Establo',
    'Archery Stables': 'Establo de arqueros', 'Workshop': 'Taller de asedio', 'Yellow Flowers': 'Flores amarillas',
    'White Flowers': 'Flores blancas', 'Purple Flowers': 'Flores lilas', 'Red Flowers': 'Flores rojas',
    'Pink Flowers': 'Flores rosas', 'Green Flowers': 'Flores verdes', 'Maya Fire': 'Fuego maya', 'Stone': 'Piedra',
    'Gold': 'Oro', 'Regenerating gold ...': 'Oro regenerándose', 'Regenerating stone ...': 'Piedra regenerándose',
    'Lumber Mill': 'Aserradero', 'Yellow Tree': 'Árbol amarillo', 'Blue Tree': 'Árbol azul', 'Chinese Tree': 'Árbol chino',
    'Purple Tree': 'Árbol lila', 'Orange Tree': 'Árbol naranja', 'Red Tree': 'Árbol rojo', 'Horror Tree': 'Árbol del terror',
    'Green Tree': 'Árbol verde', 'Blue Flag': 'Bandera azul', 'Orange Flag': 'Bandera naranja', 'Red Flag': 'Bandera roja',
    'Eagle Flag': 'Bandera del águila', 'Green Flag': 'Bandera verde', 'Skulls': 'Calaveras', 'Roman Column': 'Columna romana',
    'Skeleton Statue': 'Estatua de esqueleto', 'Minotaur Statue': 'Estatua de minotauro', 'Dragon Statue': 'Estatua de dragón',
    'Mongol Statue': 'Estatua mongola', 'King Statue': 'Estatua del rey', 'Soldier Statue': 'Estatua de soldado',
    'Viking Statue': 'Estatua vikinga', 'Fountain': 'Fuente', 'Ancient Ceramic': 'Cerámica antigua', 'Golden Totem': 'Tótem dorado',
    'Troll Hut': 'Cabaña troll', 'Troll Cave': 'Cueva troll', 'Treasure Chest': 'Cofre del tesoro',
    'Altar of Heroes': 'Altar de los héroes', "Wizard's Castle": 'Castillo del mago', 'Eagles': 'Águilas',
    'Healing Spring': 'Manantial curativo', 'Carrot Field': 'Campo de zanahorias', 'Watermelon Field': 'Campo de sandías',
    'Cathedral': 'Catedral', 'Mechanics': 'Academia de mecánica', 'Kamikaze Center': 'Centro kamikaze',
    'Fire Workshop': 'Taller de fuego', 'Treasure Mine': 'Mina del tesoro', 'Vineyard': 'Viñedo', 'Academy': 'Academia',
    'Minery Academy': 'Academia minera', 'Forestry Academy': 'Academia forestal', 'Harbor': 'Puerto',
    'Sacrifice Altar': 'Altar de sacrificios', 'Nursery': 'Guardería de animales', 'Training Stables': 'Establo de doma',
    'Noble Mansion': 'Mansión noble', 'Temple': 'Templo', 'Baths': 'Baños', 'Tavern': 'Taberna', 'Restaurant': 'Restaurante',
    'Bakery': 'Panadería', 'Allies Building': 'Casa de aliados', 'Heroes Grave': 'Tumba de héroes', 'Allies Market': 'Mercado de aliados',
    'Zeppelin Tower': 'Torre del zepelín', 'Odin Statue': 'Estatua de Odín', 'Oil Tower': 'Torre de aceite',
    'Elephant Stables': 'Establo de elefantes', 'Tower Workshop': 'Taller de torres', 'Recruitment Prize': 'Premio de reclutamiento',
    'Weather Machine': 'Máquina del clima', 'Time Machine': 'Máquina del tiempo',
    'Round Table': 'Mesa redonda', 'Mummy Pyramid': 'Pirámide de momias', 'Wizardry Academy': 'Academia de magia',
    'Water Tower': 'Torre de agua', "Neptune's Palace": 'Palacio de Neptuno', 'Elf House': 'Casa élfica', 'Fortress': 'Fortaleza',
    'Great Church': 'Gran iglesia', 'Ent Barrack': 'Cuartel de ents', 'Infernal Wall': 'Muralla infernal',
    'Infernal Quarters': 'Cuartel infernal', 'Infernal Headquarters': 'Cuartel general infernal', 'Graveyard': 'Cementerio',
    'Octopus': 'Pulpo', 'Skeleton': 'Esqueleto', 'Axe Skeleton': 'Esqueleto con hacha', 'Celestial Barracks': 'Cuartel celestial',
    'Celestial Field': 'Campo celestial', 'Mecha Barrack': 'Cuartel mecha', 'Legendary Castle': 'Castillo legendario',
    'Magnificent Castle': 'Castillo magnífico', 'Supreme Barracks': 'Cuartel supremo', 'Dragon Breeding Nest': 'Nido de dragones',
    'Diamond Castle': 'Castillo de diamante', 'Zombie Barracks': 'Cuartel zombi', 'Monsters Nest': 'Nido de monstruos',
    'Icarus Barracks': 'Cuartel de Ícaro', 'Lythos Barracks': 'Cuartel Lythos', 'Survival arena': 'Arena de supervivencia',
    'Unit Warehouse': 'Almacén de unidades', 'Hades Barrack': 'Cuartel de Hades', 'Stratos Barracks': 'Cuartel Stratos',
    'Advanced Catapult Workshop': 'Taller de catapultas avanzadas', 'Cash Wonder': 'Maravilla del cash',
    'Necro Priest Castle': 'Castillo del nigromante', 'Dark Lord Barracks': 'Cuartel del señor oscuro',
    'Rider Academy': 'Academia de jinetes', 'Dragon Riding': 'Doma de dragones', 'Protection Dome': 'Cúpula protectora',
    'Tower Enhancer': 'Potenciador de torres', 'Sky Tower': 'Torre celeste', 'Pharaohs Gold Mine': 'Mina del faraón',
    'Pharaohs Tower': 'Torre del faraón', 'Pharaohs House': 'Casa del faraón', 'Sarcophagus': 'Sarcófago',
    'Emerald Sculpture': 'Escultura de esmeralda', 'Imperial Elf Tower': 'Torre élfica imperial',
    'Imperial Elf House': 'Casa élfica imperial', 'Dark Orc Wall': 'Muralla orca oscura', 'Dragons Statue': 'Estatua de dragones',
    'Vulcano': 'Volcán', 'Gladiator Mill': 'Molino gladiador', 'Gladiator Wall': 'Muralla gladiadora', 'Soul Mixer': 'Mezclador de almas',
    # Unidades
    'Villager': 'Aldeano', 'Priest': 'Sacerdote', 'Spearman': 'Lancero', 'Swordsman': 'Espadachín', 'Swordman': 'Espadachín',
    'Light Knight': 'Caballero ligero', 'Heavy Knight': 'Caballero pesado', 'Knight': 'Caballero', 'Powerful Knight': 'Caballero poderoso',
    'Light Archer': 'Arquero ligero', 'Heavy Archer': 'Arquero pesado', 'Archer': 'Arquero', 'Archer Knight': 'Arquero a caballo',
    'Small Troll': 'Troll pequeño', 'Devious Troll': 'Troll astuto', 'Big Troll': 'Troll grande', 'Battle Troll': 'Troll de batalla',
    'War Troll': 'Troll de guerra', 'Axethrower': 'Lanzahachas', 'Boar Rider': 'Jinete de jabalí', 'Ravager Troll': 'Troll devastador',
    'Wizard': 'Mago', 'Catapult': 'Catapulta', 'Ram': 'Ariete', 'Stone Golem': 'Gólem de piedra', 'Mummy': 'Momia',
    'War Elephant': 'Elefante de guerra', 'Berserker': 'Berserker', 'Paladin': 'Paladín', 'Pikeman': 'Piquero',
    'Sheep': 'Oveja', 'Cow': 'Vaca', 'Dragon': 'Dragón', 'Princess': 'Princesa', 'Wolf': 'Lobo',
    'Healer': 'Curandera', 'Settler': 'Colono', 'Elite Swordsman': 'Espadachín de élite', 'Elite Knight': 'Caballero de élite',
    'Long Swordsman': 'Espadachín de espada larga', 'Medium Knight': 'Caballero medio', 'Medium Archer': 'Arquero medio',
    'Medium Archer Knight': 'Arquero a caballo', 'Light Archer Knight': 'Arquero a caballo ligero', 'Heavy Archer Knight': 'Arquero a caballo pesado',
    'Powerful Archer Knight': 'Arquero a caballo poderoso', 'Scorpion': 'Escorpión', 'Cannon': 'Cañón', 'Elephant': 'Elefante',
    'Rehabbed Troll': 'Troll rehabilitado', 'Warrior Princess': 'Princesa guerrera', 'Prince Arthur': 'Príncipe Arturo',
    'Ranger': 'Explorador', 'Nice Troll': 'Troll amable', 'Powerful Swordsman': 'Espadachín poderoso', 'Powerful Archer': 'Arquero poderoso',
    'Ship': 'Barco', 'Eagle': 'Águila', 'Giant Yeti': 'Yeti gigante', 'Penguin': 'Pingüino', 'Valkyrie': 'Valquiria', 'High Elf': 'Alto elfo',
    'Elite Master Knight': 'Gran maestre', 'Fire Cannon': 'Cañón de fuego', 'Monk': 'Monje', 'Engineer': 'Ingeniero', 'Horse': 'Caballo',
    'Alliance Knight': 'Caballero de la alianza', 'Chinese Archer': 'Arquero chino', 'Aztec Warrior': 'Guerrero azteca',
    'Elephant Rider': 'Jinete de elefante', 'Mobile Tower': 'Torre móvil', 'Royal Swordsman': 'Espadachín real', 'Royal Archer': 'Arquero real',
    'Royal Knight': 'Caballero real', 'Neptune': 'Neptuno', 'Infernal Demon': 'Demonio infernal', 'Demon Crusher': 'Demonio triturador',
    'Celestial Soldier': 'Soldado celestial', 'Celestial Mech': 'Mecha celestial', 'Celestial Supreme': 'Celestial supremo',
    'Scary Zombie': 'Zombi aterrador', 'Icarus': 'Ícaro', 'Lythos Titan': 'Titán Lythos', 'Stratos Titan': 'Titán Stratos',
    'Advanced Catapult': 'Catapulta avanzada', 'Necro Priest': 'Nigromante', 'Necro Dark Lord': 'Señor oscuro', 'Necro Fork Soldier': 'Soldado necro',
    'Scarab Rider': 'Jinete de escarabajo', 'Imperial Elf Sword': 'Espadachín élfico', 'Imperial Elf Archer': 'Arquero élfico', 'Elf Priest': 'Sacerdote elfo',
    'Imperial Elf Gryphon': 'Grifo élfico', 'Red Bull Rider': 'Jinete de toro rojo', 'Elven Eagle Rider': 'Jinete de águila élfico',
    'Crusher Orc': 'Orco triturador', 'Golden Paladin': 'Paladín dorado', 'Big Basher Orc': 'Gran orco', 'Black Lizard Rider': 'Jinete de lagarto negro',
    'Wyvern Rider': 'Jinete de guiverno', 'Spearman Gladiator': 'Gladiador lancero', 'Lizard Gladiator': 'Gladiador lagarto', 'Mace Gladiator': 'Gladiador de maza',
    'Bull Gladiator': 'Gladiador toro', 'Burning Tiger': 'Tigre ardiente', 'Caesar Gladiator': 'César gladiador', 'Punisher Knight': 'Caballero castigador',
}
COUNTRIES = {
    'Belgium': 'Bélgica', 'Canada': 'Canadá', 'Catalonia': 'Cataluña', 'Switzerland': 'Suiza', 'Germany': 'Alemania',
    'Spain': 'España', 'France': 'Francia', 'UK': 'Reino Unido', 'Italy': 'Italia', 'Mexico': 'México',
    'Netherlands': 'Países Bajos', 'Philippines': 'Filipinas', 'Sweden': 'Suecia', 'Turkey': 'Turquía', 'USA': 'Estados Unidos',
}


def spanish(name):
    if name in NAMES:
        return NAMES[name]
    level = re.fullmatch(r'(.+?) (I{1,3}|IV|V|VI|\d+)', name)
    if level and level[1] in NAMES:
        return f'{NAMES[level[1]]} {level[2]}'
    flag = re.fullmatch(r'(.+) Flag', name)
    if flag:
        return 'Bandera de ' + COUNTRIES.get(flag[1], flag[1])
    barracks = re.fullmatch(r'(?:Barracks? (.+)|(.+) Barracks?)', name)
    if barracks:
        return 'Cuartel: ' + (barracks[1] or barracks[2])
    return name
