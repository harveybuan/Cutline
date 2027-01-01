// The four parts of EdgeTAM through Core ML. Only the helper program calls these, from one thread.
#import <CoreML/CoreML.h>
#import <CoreVideo/CoreVideo.h>

/// There is always room for CLICKS, as Core ML runs a model whose input varies on the processor only.
enum { SIDE = 1024, GRID = 256, CLICKS = 16 };
/// A memory of a frame, a pointer to the object, and how many of both are looked at.
/// The detector's picture, and the places it looks at.
enum { FINDER = 640, PLACES = 8400 };
enum { MEMORY = 512 * 64, POINTER = 256, FRAMES = 7, POINTERS = 16 };

@interface CutlineObject : NSObject
@property(strong) MLModel *see;
@property(strong) MLModel *mark;
/// What was seen in the last picture.
@property(strong) id<MLFeatureProvider> seen;
/// These two are only there while an object is followed.
@property(strong) MLModel *remember;
@property(strong) MLModel *recall;
/// What was seen in the last picture with the earlier ones in mind.
@property(strong) MLFeatureValue *recalled;
@end
@implementation CutlineObject
@end

static void say(NSError *error, NSString *other, char *why, size_t room) {
    strlcpy(why, (error.localizedDescription ?: other).UTF8String, room);
}

/// Compiles a model package to a place where Core ML can open it.
int cutline_object_compile(const char *package, const char *to, char *why, size_t room) {
    @autoreleasepool {
        NSError *error = nil;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        NSURL *made = [MLModel compileModelAtURL:[NSURL fileURLWithPath:@(package)] error:&error];
#pragma clang diagnostic pop
        if (made && [NSFileManager.defaultManager moveItemAtURL:made
                                                          toURL:[NSURL fileURLWithPath:@(to)]
                                                          error:&error]) return 1;
        say(error, @"The model could not be prepared.", why, room);
        return 0;
    }
}

void *cutline_object_open(const char *see, const char *mark, char *why, size_t room) {
    @autoreleasepool {
        NSError *error = nil;
        MLModelConfiguration *how = [MLModelConfiguration new];
        how.computeUnits = MLComputeUnitsAll;
        CutlineObject *model = [CutlineObject new];
        model.see = [MLModel modelWithContentsOfURL:[NSURL fileURLWithPath:@(see)] configuration:how error:&error];
        // The Neural Engine is the fastest for the others, but it gets this one wrong.
        MLModelConfiguration *other = [MLModelConfiguration new];
        other.computeUnits = MLComputeUnitsCPUAndGPU;
        if (model.see) model.mark = [MLModel modelWithContentsOfURL:[NSURL fileURLWithPath:@(mark)] configuration:other error:&error];
        if (model.mark) return (void *)CFBridgingRetain(model);
        say(error, @"The model could not be opened.", why, room);
        return NULL;
    }
}

int cutline_object_open_memory(void *handle, const char *remember, const char *recall, char *why, size_t room) {
    @autoreleasepool {
        CutlineObject *model = (__bridge CutlineObject *)handle;
        NSError *error = nil;
        MLModelConfiguration *how = [MLModelConfiguration new];
        how.computeUnits = MLComputeUnitsAll;
        MLModel *first = [MLModel modelWithContentsOfURL:[NSURL fileURLWithPath:@(remember)] configuration:how error:&error];
        MLModel *second = first ? [MLModel modelWithContentsOfURL:[NSURL fileURLWithPath:@(recall)] configuration:how error:&error] : nil;
        if (second) {
            model.remember = first;
            model.recall = second;
            return 1;
        }
        say(error, @"The model could not be opened.", why, room);
        return 0;
    }
}

/// A square picture as Core ML takes it, from red first and four bytes each. Nothing when there is no memory.
static CVPixelBufferRef pixels(const uint8_t *rgba, size_t side) {
    CVPixelBufferRef picture = NULL;
    NSDictionary *how = @{(id)kCVPixelBufferIOSurfacePropertiesKey: @{}};
    if (CVPixelBufferCreate(NULL, side, side, kCVPixelFormatType_32BGRA, (__bridge CFDictionaryRef)how, &picture)) return NULL;
    BOOL held = CVPixelBufferLockBaseAddress(picture, 0) == kCVReturnSuccess;
    uint8_t *to = held ? CVPixelBufferGetBaseAddress(picture) : NULL;
    if (!to) {
        if (held) CVPixelBufferUnlockBaseAddress(picture, 0);
        CVPixelBufferRelease(picture);
        return NULL;
    }
    size_t row = CVPixelBufferGetBytesPerRow(picture);
    for (size_t y = 0; y < side; y++) for (size_t x = 0; x < side; x++) {
        const uint8_t *p = rgba + (y * side + x) * 4;
        uint8_t *q = to + y * row + x * 4;
        q[0] = p[2]; q[1] = p[1]; q[2] = p[0]; q[3] = 255;
    }
    CVPixelBufferUnlockBaseAddress(picture, 0);
    return picture;
}

/// A picture of SIDE by SIDE pixels, red first, four bytes each.
int cutline_object_see(void *handle, const uint8_t *rgba, char *why, size_t room) {
    @autoreleasepool {
        CutlineObject *model = (__bridge CutlineObject *)handle;
        model.seen = nil;
        model.recalled = nil;
        NSError *error = nil;
        CVPixelBufferRef picture = pixels(rgba, SIDE);
        if (!picture) {
            say(nil, @"There is no memory for the picture.", why, room);
            return 0;
        }
        MLDictionaryFeatureProvider *in = [[MLDictionaryFeatureProvider alloc]
            initWithDictionary:@{@"picture": [MLFeatureValue featureValueWithPixelBuffer:picture]} error:&error];
        if (in) model.seen = [model.see predictionFromFeatures:in error:&error];
        CVPixelBufferRelease(picture);
        if (model.seen) return 1;
        say(error, @"The picture could not be read.", why, room);
        return 0;
    }
}

static MLMultiArray *floats(NSArray<NSNumber *> *shape, const float *from, NSError **error) {
    MLMultiArray *made = [[MLMultiArray alloc] initWithShape:shape dataType:MLMultiArrayDataTypeFloat32 error:error];
    if (!made) return nil;
    size_t bytes = made.count * sizeof(float);
    [made getMutableBytesWithHandler:^(void *to, NSInteger size, NSArray<NSNumber *> *strides) {
        if (from) memcpy(to, from, MIN(bytes, (size_t)size)); else memset(to, 0, size);
    }];
    return made;
}
/// Copies numbers out in reading order, whatever steps Core ML keeps them in.
static BOOL numbers(MLMultiArray *from, float *to, NSInteger count) {
    if (!from || from.count != count || from.dataType != MLMultiArrayDataTypeFloat32) return NO;
    NSInteger dims = from.shape.count, next = 1;
    BOOL plain = YES;
    for (NSInteger d = dims - 1; d >= 0; d--) {
        plain = plain && (from.shape[d].integerValue == 1 || from.strides[d].integerValue == next);
        next *= from.shape[d].integerValue;
    }
    [from getBytesWithHandler:^(const void *bytes, NSInteger size) {
        if (plain && size >= (NSInteger)(count * sizeof(float))) { memcpy(to, bytes, count * sizeof(float)); return; }
        const float *all = bytes;
        for (NSInteger i = 0; i < count; i++) {
            NSInteger rest = i, at = 0;
            for (NSInteger d = dims - 1; d >= 0; d--) {
                NSInteger side = from.shape[d].integerValue;
                at += (rest % side) * from.strides[d].integerValue;
                rest /= side;
            }
            to[i] = all[at];
        }
    }];
    return YES;
}

/// `points` are x and y from 0 to SIDE. `earlier` is a grid of an answer before, or nothing.
/// `plain` is for the frame an object is followed from, `recalled` for those after it.
/// Gives four grids, how good each is, its pointer, and whether the object is there: above zero.
int cutline_object_mark(void *handle, const float *points, const float *labels, int count,
                        const float *earlier, int plain, int recalled, float *grids, float *good,
                        float *there, float *pointers, char *why, size_t room) {
    @autoreleasepool {
        CutlineObject *model = (__bridge CutlineObject *)handle;
        if (!model.seen) { say(nil, @"No picture was read yet.", why, room); return 0; }
        NSError *error = nil;
        float has = earlier ? 1 : 0, is_plain = plain ? 1 : 0;
        if (count < 1 || count > CLICKS) { say(nil, @"Too many clicks.", why, room); return 0; }
        float places[CLICKS * 2] = {0}, kinds[CLICKS];
        // What is not used, the model does not look at.
        for (int i = 0; i < CLICKS; i++) kinds[i] = i < count ? labels[i] : -2;
        memcpy(places, points, (size_t)count * 2 * sizeof(float));
        NSMutableDictionary *all = [NSMutableDictionary new];
        for (NSString *name in @[@"seen", @"fine", @"finer"]) all[name] = [model.seen featureValueForName:name];
        if (recalled) {
            if (!model.recalled) { say(nil, @"Nothing is followed yet.", why, room); return 0; }
            all[@"seen"] = model.recalled;
        }
        NSDictionary<NSString *, MLMultiArray *> *given = @{
            @"points": floats(@[@1, @(CLICKS), @2], places, &error) ?: (id)NSNull.null,
            @"labels": floats(@[@1, @(CLICKS)], kinds, &error) ?: (id)NSNull.null,
            @"earlier": floats(@[@1, @1, @(GRID), @(GRID)], earlier, &error) ?: (id)NSNull.null,
            @"has_earlier": floats(@[@1], &has, &error) ?: (id)NSNull.null,
            @"plain": floats(@[@1], &is_plain, &error) ?: (id)NSNull.null,
        };
        for (NSString *name in given) if ((id)given[name] != NSNull.null) all[name] = [MLFeatureValue featureValueWithMultiArray:given[name]];
        MLDictionaryFeatureProvider *in = [[MLDictionaryFeatureProvider alloc] initWithDictionary:all error:&error];
        id<MLFeatureProvider> out = in ? [model.mark predictionFromFeatures:in error:&error] : nil;
        if (out && numbers([out featureValueForName:@"masks"].multiArrayValue, grids, 4 * GRID * GRID)
                && numbers([out featureValueForName:@"good"].multiArrayValue, good, 4)
                && numbers([out featureValueForName:@"there"].multiArrayValue, there, 1)
                && numbers([out featureValueForName:@"pointers"].multiArrayValue, pointers, 4 * POINTER)) return 1;
        say(error, @"The model gave no answer.", why, room);
        return 0;
    }
}

/// Runs a part on the last picture and some numbers.
static id<MLFeatureProvider> run(MLModel *part, CutlineObject *model, NSDictionary<NSString *, MLMultiArray *> *given, NSError **error) {
    NSMutableDictionary *all = [NSMutableDictionary new];
    all[@"seen"] = [model.seen featureValueForName:@"seen"];
    for (NSString *name in given) if ((id)given[name] != NSNull.null) all[name] = [MLFeatureValue featureValueWithMultiArray:given[name]];
    MLDictionaryFeatureProvider *in = [[MLDictionaryFeatureProvider alloc] initWithDictionary:all error:error];
    return in ? [part predictionFromFeatures:in error:error] : nil;
}
/// The last picture and the mask in it, above zero on the object, as a memory.
int cutline_object_remember(void *handle, const float *mask, float *memory, char *why, size_t room) {
    @autoreleasepool {
        CutlineObject *model = (__bridge CutlineObject *)handle;
        NSError *error = nil;
        id<MLFeatureProvider> out = model.seen && model.remember ? run(model.remember, model, @{
            @"mask": floats(@[@1, @1, @(GRID), @(GRID)], mask, &error) ?: (id)NSNull.null,
        }, &error) : nil;
        if (out && numbers([out featureValueForName:@"memory"].multiArrayValue, memory, MEMORY)) return 1;
        say(error, @"The model gave no answer.", why, room);
        return 0;
    }
}
/// Looks at the last picture with memories in mind. `has` and `has_pointer` are 1 for each that is there.
int cutline_object_recall(void *handle, const float *memories, const float *pointers, const float *has,
                          const float *has_pointer, char *why, size_t room) {
    @autoreleasepool {
        CutlineObject *model = (__bridge CutlineObject *)handle;
        NSError *error = nil;
        id<MLFeatureProvider> out = model.seen && model.recall ? run(model.recall, model, @{
            @"memories": floats(@[@(FRAMES), @512, @64], memories, &error) ?: (id)NSNull.null,
            @"pointers": floats(@[@(POINTERS), @(POINTER)], pointers, &error) ?: (id)NSNull.null,
            @"has": floats(@[@(FRAMES)], has, &error) ?: (id)NSNull.null,
            @"has_pointer": floats(@[@(POINTERS)], has_pointer, &error) ?: (id)NSNull.null,
        }, &error) : nil;
        model.recalled = [out featureValueForName:@"recalled"];
        if (model.recalled) return 1;
        say(error, @"The model gave no answer.", why, room);
        return 0;
    }
}

/// The detector of people and things. It is exact on the graphics chip, and a little off on the Neural Engine.
/// The network that makes a tile of LARGE_TILE points twice as large.
enum { LARGE_TILE = 512 };
void *cutline_large_open(const char *path, char *why, size_t room) {
    @autoreleasepool {
        NSError *error = nil;
        MLModelConfiguration *how = [MLModelConfiguration new];
        // Three times as fast on the Neural Engine, and right there to a quarter of a step of 255.
        how.computeUnits = MLComputeUnitsAll;
        MLModel *model = [MLModel modelWithContentsOfURL:[NSURL fileURLWithPath:@(path)] configuration:how error:&error];
        if (model) return (void *)CFBridgingRetain(model);
        say(error, @"The model could not be opened.", why, room);
        return NULL;
    }
}
/// Red, green and blue one after the other, 65535 for all there is, in and out.
int cutline_large_make(void *handle, const uint16_t *tile, uint16_t *large, char *why, size_t room) {
    @autoreleasepool {
        MLModel *model = (__bridge MLModel *)handle;
        NSError *error = nil;
        MLMultiArray *in = [[MLMultiArray alloc] initWithShape:@[@1, @3, @(LARGE_TILE), @(LARGE_TILE)] dataType:MLMultiArrayDataTypeFloat16 error:&error];
        if (!in) {
            say(error, @"There is no memory for the picture.", why, room);
            return 0;
        }
        [in getMutableBytesWithHandler:^(void *bytes, NSInteger size, NSArray<NSNumber *> *strides) {
            for (size_t c = 0; c < 3; c++) for (size_t y = 0; y < LARGE_TILE; y++) {
                const uint16_t *from = tile + (c * LARGE_TILE + y) * LARGE_TILE;
                __fp16 *to = (__fp16 *)bytes + c * strides[1].unsignedIntegerValue + y * strides[2].unsignedIntegerValue;
                for (size_t x = 0; x < LARGE_TILE; x++) to[x] = (__fp16)(from[x] / 65535.f);
            }
        }];
        id<MLFeatureProvider> asked = [[MLDictionaryFeatureProvider alloc] initWithDictionary:@{@"picture": [MLFeatureValue featureValueWithMultiArray:in]} error:&error];
        MLMultiArray *out = asked ? [[model predictionFromFeatures:asked error:&error] featureValueForName:@"large"].multiArrayValue : nil;
        enum { WIDE = LARGE_TILE * 2 };
        if (!out || out.dataType != MLMultiArrayDataTypeFloat16 || out.count != 3 * WIDE * WIDE || out.strides[3].integerValue != 1) {
            say(error, @"The model gave no answer.", why, room);
            return 0;
        }
        __block BOOL sound = YES;
        NSArray<NSNumber *> *strides = out.strides;
        [out getBytesWithHandler:^(const void *bytes, NSInteger size) {
            for (size_t c = 0; c < 3; c++) for (size_t y = 0; y < WIDE; y++) {
                const __fp16 *from = (const __fp16 *)bytes + c * strides[1].unsignedIntegerValue + y * strides[2].unsignedIntegerValue;
                uint16_t *to = large + (c * WIDE + y) * WIDE;
                float all = 0;
                for (size_t x = 0; x < WIDE; x++) {
                    float v = from[x];
                    all += v;
                    to[x] = (uint16_t)(fminf(fmaxf(v, 0), 1) * 65535.f + .5f);
                }
                if (!isfinite(all)) sound = NO;
            }
        }];
        if (sound) return 1;
        say(nil, @"The model gave no answer.", why, room);
        return 0;
    }
}

void *cutline_subjects_open(const char *path, char *why, size_t room) {
    @autoreleasepool {
        NSError *error = nil;
        MLModelConfiguration *how = [MLModelConfiguration new];
        how.computeUnits = MLComputeUnitsCPUAndGPU;
        MLModel *model = [MLModel modelWithContentsOfURL:[NSURL fileURLWithPath:@(path)] configuration:how error:&error];
        if (model) return (void *)CFBridgingRetain(model);
        say(error, @"The model could not be opened.", why, room);
        return NULL;
    }
}
/// `boxes` gets a middle and a size for each place, `sure` a number for each kind of thing there.
int cutline_subjects_find(void *handle, const uint8_t *rgba, float *boxes, float *sure, char *why, size_t room) {
    @autoreleasepool {
        MLModel *model = (__bridge MLModel *)handle;
        NSError *error = nil;
        CVPixelBufferRef picture = pixels(rgba, FINDER);
        if (!picture) {
            say(nil, @"There is no memory for the picture.", why, room);
            return 0;
        }
        MLDictionaryFeatureProvider *in = [[MLDictionaryFeatureProvider alloc]
            initWithDictionary:@{@"picture": [MLFeatureValue featureValueWithPixelBuffer:picture]} error:&error];
        id<MLFeatureProvider> out = in ? [model predictionFromFeatures:in error:&error] : nil;
        CVPixelBufferRelease(picture);
        if (out && numbers([out featureValueForName:@"boxes"].multiArrayValue, boxes, PLACES * 4)
                && numbers([out featureValueForName:@"sure"].multiArrayValue, sure, PLACES * 80)) return 1;
        say(error, @"The model gave no answer.", why, room);
        return 0;
    }
}
